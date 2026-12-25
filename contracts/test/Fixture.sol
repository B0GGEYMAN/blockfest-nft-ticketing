// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BlockFestTickets} from "../src/BlockFestTickets.sol";

/// @dev Shared setup: one event, 60 days out, with 10 general seats and 4 VIP seats.
abstract contract Fixture is Test {
    BlockFestTickets internal tickets;

    address internal admin = makeAddr("admin");
    address internal organiser = makeAddr("organiser");
    address internal scanner = makeAddr("scanner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    uint256 internal constant NOW = 1_800_000_000;
    uint64 internal constant START = uint64(NOW + 60 days);
    uint64 internal constant END = START + 6 hours;
    uint96 internal constant BASE = 0.1 ether;
    uint96 internal constant VIP_BASE = 0.5 ether;
    uint32 internal constant WALLET_LIMIT = 4;

    uint256 internal eventId;
    bytes32[] internal noProof;

    BlockFestTickets.Tier internal constant GENERAL = BlockFestTickets.Tier.General;
    BlockFestTickets.Tier internal constant VIP = BlockFestTickets.Tier.Vip;

    function setUp() public virtual {
        vm.warp(NOW);
        tickets = new BlockFestTickets(admin, organiser);
        eventId = _create(_params());
        vm.prank(organiser);
        tickets.setScanner(eventId, scanner, true);
    }

    function _params() internal pure returns (BlockFestTickets.EventParams memory p) {
        p.name = "Block Party";
        p.metadataURI = "ipfs://metadata";
        p.startTime = START;
        p.endTime = END;
        p.maxPerWallet = WALLET_LIMIT;
        p.general = BlockFestTickets.TierConfig({
            basePrice: BASE,
            floorPrice: 0.05 ether,
            capPrice: 0.2 ether,
            supply: 10
        });
        p.vip = BlockFestTickets.TierConfig({
            basePrice: VIP_BASE,
            floorPrice: 0.3 ether,
            capPrice: 1 ether,
            supply: 4
        });
    }

    function _create(BlockFestTickets.EventParams memory p) internal returns (uint256) {
        vm.prank(organiser);
        return tickets.createEvent(p);
    }

    /// @dev Buys a general ticket at the exact price. Reads the price first, so the prank covers only the purchase.
    function _buy(address buyer) internal returns (uint256) {
        uint256 price = tickets.quote(eventId, GENERAL);
        hoax(buyer, price);
        return tickets.buyTicket{value: price}(eventId, GENERAL, price, noProof);
    }

    function _paid(uint256 tokenId) internal view returns (uint256) {
        return tickets.ticketInfo(tokenId).paid;
    }

    function _escrow() internal view returns (uint256) {
        return tickets.ledgerInfo(eventId).escrow;
    }

    function _liability() internal view returns (uint256) {
        return tickets.ledgerInfo(eventId).liability;
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }
}
