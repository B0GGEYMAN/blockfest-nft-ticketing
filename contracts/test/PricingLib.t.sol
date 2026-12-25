// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PricingLib} from "../src/PricingLib.sol";

contract PricingLibTest is Test {
    struct Vector {
        uint256 base;
        uint256 floor;
        uint256 cap;
        uint256 sold;
        uint256 supply;
        uint256 timeLeft;
        uint256 price;
    }

    function test_MatchesSharedVectors() public view {
        string memory json = vm.readFile("test/vectors/pricing-vectors.json");
        uint256 count = vm.parseJsonUint(json, ".priceCount");
        assertGt(count, 0);
        for (uint256 i = 0; i < count; i++) {
            Vector memory v = _read(json, string.concat(".prices[", vm.toString(i), "]"));
            uint256 actual = PricingLib.price(v.base, v.floor, v.cap, v.sold, v.supply, v.timeLeft);
            assertEq(actual, v.price, string.concat("vector ", vm.toString(i)));
        }
    }

    function testFuzz_StaysWithinFloorAndCap(uint96 a, uint96 b, uint96 c, uint32 sold, uint32 supply, uint64 timeLeft)
        public
        pure
    {
        (uint256 floor, uint256 base, uint256 cap) = _sorted(a, b, c);
        uint256 n = bound(supply, 1, type(uint32).max);
        uint256 price = PricingLib.price(base, floor, cap, bound(sold, 0, n), n, timeLeft);
        assertGe(price, floor);
        assertLe(price, cap);
    }

    function testFuzz_NeverFallsAsSeatsSell(uint96 base, uint32 sold, uint32 supply, uint64 timeLeft) public pure {
        uint256 n = bound(supply, 1, type(uint32).max);
        uint256 s = bound(sold, 0, n - 1);
        uint256 cap = type(uint256).max;
        assertLe(
            PricingLib.price(base, 0, cap, s, n, timeLeft), PricingLib.price(base, 0, cap, s + 1, n, timeLeft)
        );
    }

    function testFuzz_NeverFallsAsEventNears(uint96 base, uint32 sold, uint64 timeLeft) public pure {
        uint256 s = bound(sold, 0, 1_000);
        uint256 t = bound(timeLeft, 1, type(uint64).max);
        uint256 cap = type(uint256).max;
        assertLe(PricingLib.price(base, 0, cap, s, 1_000, t), PricingLib.price(base, 0, cap, s, 1_000, t - 1));
    }

    function _read(string memory json, string memory at) private pure returns (Vector memory v) {
        v.base = vm.parseJsonUint(json, string.concat(at, ".base"));
        v.floor = vm.parseJsonUint(json, string.concat(at, ".floor"));
        v.cap = vm.parseJsonUint(json, string.concat(at, ".cap"));
        v.sold = vm.parseJsonUint(json, string.concat(at, ".sold"));
        v.supply = vm.parseJsonUint(json, string.concat(at, ".supply"));
        v.timeLeft = vm.parseJsonUint(json, string.concat(at, ".timeLeft"));
        v.price = vm.parseJsonUint(json, string.concat(at, ".price"));
    }

    function _sorted(uint256 a, uint256 b, uint256 c) private pure returns (uint256, uint256, uint256) {
        if (a > b) (a, b) = (b, a);
        if (b > c) (b, c) = (c, b);
        if (a > b) (a, b) = (b, a);
        return (a, b, c);
    }
}
