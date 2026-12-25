// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BlockFestTickets} from "../src/BlockFestTickets.sol";

/// @dev Drives random sequences over two events and five wallets. Each action returns early when the
///      contract should refuse it, and foundry.toml sets `fail_on_revert`, so an unexpected revert fails the run.
contract Handler is Test {
    /// @dev Events cannot start or be cancelled before this many calls, so every run has a sales phase.
    uint256 private constant SALES_PHASE = 40;
    BlockFestTickets.Tier private constant GENERAL = BlockFestTickets.Tier.General;

    BlockFestTickets public immutable tickets;
    address public immutable organiser;
    address[] private actors;
    uint256 private calls;

    modifier counted() {
        calls++;
        _;
    }

    constructor(BlockFestTickets tickets_, address organiser_) {
        tickets = tickets_;
        organiser = organiser_;
        for (uint256 i = 1; i <= 5; i++) {
            actors.push(makeAddr(string.concat("actor", vm.toString(i))));
        }
    }

    function buy(uint256 actorSeed, uint256 eventSeed, uint96 extra) external counted {
        uint256 id = _event(eventSeed);
        address buyer = _actor(actorSeed);
        BlockFestTickets.EventData memory e = tickets.eventInfo(id);
        BlockFestTickets.TierData memory t = tickets.tierInfo(id, GENERAL);
        if (e.cancelled || block.timestamp >= e.startTime || t.sold == t.supply) return;
        if (tickets.purchases(id, buyer) == e.maxPerWallet) return;

        uint256 price = tickets.quote(id, GENERAL);
        uint256 value = price + extra;
        hoax(buyer, value);
        tickets.buyTicket{value: value}(id, GENERAL, price, new bytes32[](0));
        assertEq(buyer.balance, extra, "change not returned");
    }

    function refund(uint256 tokenSeed) external counted {
        if (tickets.totalSupply() == 0) return;
        (uint256 tokenId, address holder) = _token(tokenSeed);
        uint256 expected = tickets.refundQuote(tokenId);
        if (expected == 0) return;
        vm.prank(holder);
        assertEq(tickets.refundTicket(tokenId, expected), expected, "refund differs from quote");
    }

    function transfer(uint256 tokenSeed, uint256 actorSeed) external counted {
        if (tickets.totalSupply() == 0) return;
        (uint256 tokenId, address holder) = _token(tokenSeed);
        BlockFestTickets.Ticket memory ticket = tickets.ticketInfo(tokenId);
        if (ticket.used && block.timestamp <= tickets.eventInfo(ticket.eventId).endTime) return;
        vm.prank(holder);
        tickets.transferFrom(holder, _actor(actorSeed), tokenId);
    }

    function checkIn(uint256 tokenSeed) external counted {
        if (tickets.totalSupply() == 0) return;
        (uint256 tokenId, address holder) = _token(tokenSeed);
        BlockFestTickets.Ticket memory ticket = tickets.ticketInfo(tokenId);
        BlockFestTickets.EventData memory e = tickets.eventInfo(ticket.eventId);
        bool open = block.timestamp + tickets.CHECK_IN_LEAD() >= e.startTime && block.timestamp <= e.endTime;
        if (ticket.used || e.cancelled || !open) return;
        vm.prank(organiser);
        tickets.checkIn(tokenId, holder);
    }

    /// @dev Rare, so most runs exercise the normal lifecycle. Hashing evens out the fuzzer's favourite values.
    function cancel(uint256 eventSeed, uint256 dice) external counted {
        uint256 id = _event(eventSeed);
        if (calls < SALES_PHASE || uint256(keccak256(abi.encode(dice, calls))) % 10 != 0) return;
        if (tickets.eventInfo(id).cancelled || block.timestamp >= tickets.settlementTime(id)) return;
        vm.prank(organiser);
        tickets.cancelEvent(id);
    }

    function release(uint256 eventSeed) external counted {
        uint256 id = _event(eventSeed);
        if (tickets.eventInfo(id).cancelled || block.timestamp < tickets.settlementTime(id)) return;
        uint256 expected = tickets.ledgerInfo(id).escrow;
        if (expected == 0) return;
        vm.prank(organiser);
        assertEq(tickets.releaseProceeds(id), expected, "wrong proceeds");
    }

    function claimKeptShare(uint256 actorSeed, uint256 eventSeed) external counted {
        uint256 id = _event(eventSeed);
        address account = _actor(actorSeed);
        uint256 expected = tickets.keptShares(id, account);
        if (!tickets.eventInfo(id).cancelled || expected == 0) return;
        vm.prank(account);
        assertEq(tickets.claimKeptShare(id), expected, "wrong kept share");
    }

    function withdraw(uint256 actorSeed) external counted {
        address account = actorSeed % 6 == 0 ? organiser : _actor(actorSeed);
        uint256 credit = tickets.credits(account);
        if (credit == 0) return;
        uint256 before = account.balance;
        vm.prank(account);
        tickets.withdraw(payable(account));
        assertEq(account.balance, before + credit, "wrong withdrawal");
    }

    function wait_(uint256 time) external counted {
        vm.warp(block.timestamp + bound(time, 1 hours, 3 days));
    }

    /// @dev Random waits rarely land inside the short check-in window, so jump to an event's start.
    function arrive(uint256 eventSeed) external counted {
        uint256 startTime = tickets.eventInfo(_event(eventSeed)).startTime;
        if (calls >= SALES_PHASE && startTime > block.timestamp) vm.warp(startTime);
    }

    function creditsOfEveryone() external view returns (uint256 sum) {
        sum = tickets.credits(organiser);
        for (uint256 i = 0; i < actors.length; i++) {
            sum += tickets.credits(actors[i]);
        }
    }

    function keptSharesOfEveryone(uint256 id) external view returns (uint256 sum) {
        for (uint256 i = 0; i < actors.length; i++) {
            sum += tickets.keptShares(id, actors[i]);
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
        // Start every run with a few live tickets in both events.
        for (uint256 i = 0; i < 6; i++) {
            handler.buy(i, i, 0);
        }
        targetContract(address(handler));
    }

    /// The contract holds exactly what it owes: unclaimed credits plus every event's escrow.
    function invariant_BalanceEqualsCreditsPlusEscrow() public view {
        uint256 owed = tickets.totalCredits() + tickets.ledgerInfo(1).escrow + tickets.ledgerInfo(2).escrow;
        assertEq(address(tickets).balance, owed);
        assertEq(tickets.totalCredits(), handler.creditsOfEveryone());
    }

    /// Until it settles, an event holds exactly what its buyers get back if it is cancelled.
    function invariant_EscrowCoversLiveTickets() public view {
        for (uint256 id = 1; id <= 2; id++) {
            BlockFestTickets.Ledger memory ledger = tickets.ledgerInfo(id);
            bool settled = !tickets.eventInfo(id).cancelled && block.timestamp >= tickets.settlementTime(id);
            if (settled) continue;
            assertEq(ledger.liability, _liveValue(id));
            assertEq(ledger.escrow, ledger.liability + handler.keptSharesOfEveryone(id));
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

    function _liveValue(uint256 id) private view returns (uint256 sum) {
        uint256 supply = tickets.totalSupply();
        for (uint256 i = 0; i < supply; i++) {
            BlockFestTickets.Ticket memory ticket = tickets.ticketInfo(tickets.tokenByIndex(i));
            if (ticket.eventId == id) sum += ticket.paid;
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
