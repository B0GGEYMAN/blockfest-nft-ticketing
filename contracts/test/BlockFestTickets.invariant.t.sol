// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BlockFestTickets} from "../src/BlockFestTickets.sol";

/// @dev Drives random but plausible sequences over two events and five wallets.
contract Handler is Test {
    BlockFestTickets public immutable tickets;
    address public immutable organiser;
    address[] private actors;

    constructor(BlockFestTickets tickets_, address organiser_) {
        tickets = tickets_;
        organiser = organiser_;
        for (uint256 i = 1; i <= 5; i++) {
            actors.push(vm.addr(i));
        }
    }

    function buy(uint256 actorSeed, uint256 eventSeed, uint96 extra) external {
        uint256 id = _event(eventSeed);
        uint256 value = tickets.quote(id, BlockFestTickets.Tier.General) + extra;
        bytes32[] memory none = new bytes32[](0);
        hoax(_actor(actorSeed), value);
        tickets.buyTicket{value: value}(id, BlockFestTickets.Tier.General, value, none);
    }

    function refund(uint256 tokenSeed) external {
        (uint256 tokenId, address holder) = _token(tokenSeed);
        vm.prank(holder);
        tickets.refundTicket(tokenId);
    }

    function transfer(uint256 tokenSeed, uint256 actorSeed) external {
        (uint256 tokenId, address holder) = _token(tokenSeed);
        vm.prank(holder);
        tickets.transferFrom(holder, _actor(actorSeed), tokenId);
    }

    function checkIn(uint256 tokenSeed) external {
        (uint256 tokenId, address holder) = _token(tokenSeed);
        vm.prank(organiser);
        tickets.checkIn(tokenId, holder);
    }

    /// @dev Rare, so most runs exercise the normal lifecycle.
    function cancel(uint256 eventSeed, uint256 dice) external {
        if (dice % 10 != 0) return;
        vm.prank(organiser);
        tickets.cancelEvent(_event(eventSeed));
    }

    function release(uint256 eventSeed) external {
        vm.prank(organiser);
        tickets.releaseProceeds(_event(eventSeed));
    }

    function withdraw(uint256 actorSeed) external {
        address account = actorSeed % 6 == 0 ? organiser : _actor(actorSeed);
        vm.prank(account);
        tickets.withdraw(payable(account));
    }

    function wait_(uint256 time) external {
        vm.warp(block.timestamp + bound(time, 1 hours, 3 days));
    }

    /// @dev Random waits rarely land inside the short check-in window, so jump to an event's start.
    function arrive(uint256 eventSeed) external {
        uint256 startTime = tickets.eventInfo(_event(eventSeed)).startTime;
        if (startTime > block.timestamp) vm.warp(startTime);
    }

    function creditsOfEveryone() external view returns (uint256 sum) {
        sum = tickets.credits(organiser);
        for (uint256 i = 0; i < actors.length; i++) {
            sum += tickets.credits(actors[i]);
        }
    }

    function _actor(uint256 seed) private view returns (address) {
        return actors[seed % actors.length];
    }

    function _event(uint256 seed) private pure returns (uint256) {
        return 1 + (seed % 2);
    }

    function _token(uint256 seed) private view returns (uint256 tokenId, address holder) {
        tokenId = tickets.tokenByIndex(seed % tickets.totalSupply());
        holder = tickets.ownerOf(tokenId);
    }
}

contract BlockFestTicketsInvariantTest is Test {
    BlockFestTickets private tickets;
    Handler private handler;

    function setUp() public {
        vm.warp(1_800_000_000);
        address organiser = makeAddr("organiser");
        tickets = new BlockFestTickets(makeAddr("admin"), organiser);
        _create(organiser, 25 days);
        _create(organiser, 40 days);
        handler = new Handler(tickets, organiser);
        targetContract(address(handler));
    }

    /// The contract holds exactly what it owes: unclaimed credits plus every event's escrow.
    function invariant_BalanceEqualsCreditsPlusEscrow() public view {
        uint256 owed = tickets.totalCredits() + tickets.ledgerInfo(1).escrow + tickets.ledgerInfo(2).escrow;
        assertEq(address(tickets).balance, owed);
        assertEq(tickets.totalCredits(), handler.creditsOfEveryone());
    }

    /// Every event can pay back all of its live, unused tickets in full until it settles.
    function invariant_EscrowCoversLiveTickets() public view {
        for (uint256 id = 1; id <= 2; id++) {
            BlockFestTickets.Ledger memory ledger = tickets.ledgerInfo(id);
            assertGe(ledger.escrow, ledger.liability);
            bool settled = !tickets.eventInfo(id).cancelled && block.timestamp >= tickets.settlementTime(id);
            if (!settled) assertEq(ledger.liability, _unusedValue(id));
        }
    }

    /// `sold` is the number of tickets in existence and never passes the supply.
    function invariant_SoldMatchesLiveTickets() public view {
        uint256 sold;
        for (uint256 id = 1; id <= 2; id++) {
            BlockFestTickets.TierData memory tier = tickets.tierInfo(id, BlockFestTickets.Tier.General);
            assertLe(tier.sold, tier.supply);
            sold += tier.sold;
        }
        assertEq(sold, tickets.totalSupply());
    }

    function _unusedValue(uint256 id) private view returns (uint256 sum) {
        uint256 supply = tickets.totalSupply();
        for (uint256 i = 0; i < supply; i++) {
            BlockFestTickets.Ticket memory ticket = tickets.ticketInfo(tickets.tokenByIndex(i));
            if (ticket.eventId == id && !ticket.used) sum += ticket.paid;
        }
    }

    function _create(address organiser, uint256 startsIn) private {
        BlockFestTickets.EventParams memory p;
        p.name = "Invariant";
        p.startTime = uint64(block.timestamp + startsIn);
        p.endTime = p.startTime + 6 hours;
        p.maxPerWallet = 10;
        p.general = BlockFestTickets.TierConfig({
            basePrice: 0.1 ether,
            floorPrice: 0.05 ether,
            capPrice: 0.2 ether,
            supply: 20
        });
        vm.prank(organiser);
        tickets.createEvent(p);
    }
}
