// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {BlockFestTickets} from "../src/BlockFestTickets.sol";
import {Fixture} from "./Fixture.sol";

/// @dev Tries to refund its ticket from inside the mint callback or while receiving ether.
contract ReentrantBuyer is IERC721Receiver {
    enum Attack {
        OnMint,
        OnWithdraw
    }

    BlockFestTickets private immutable tickets;
    Attack private immutable attack;
    bool public blocked;

    constructor(BlockFestTickets tickets_, Attack attack_) {
        tickets = tickets_;
        attack = attack_;
    }

    function buy(uint256 eventId, uint256 price) external returns (uint256) {
        bytes32[] memory none = new bytes32[](0);
        return tickets.buyTicket{value: price}(eventId, BlockFestTickets.Tier.General, price, none);
    }

    function refundAndWithdraw(uint256 tokenId) external {
        tickets.refundTicket(tokenId, 0);
        tickets.withdraw(payable(address(this)));
    }

    function onERC721Received(address, address, uint256 tokenId, bytes calldata) external returns (bytes4) {
        if (attack == Attack.OnMint) {
            try tickets.refundTicket(tokenId, 0) {}
            catch (bytes memory reason) {
                blocked = bytes4(reason) == ReentrancyGuard.ReentrancyGuardReentrantCall.selector;
            }
        }
        return IERC721Receiver.onERC721Received.selector;
    }

    receive() external payable {
        if (attack == Attack.OnWithdraw) {
            try tickets.withdraw(payable(address(this))) {}
            catch (bytes memory reason) {
                blocked = bytes4(reason) == ReentrancyGuard.ReentrancyGuardReentrantCall.selector;
            }
        }
    }
}

contract BlockFestTicketsTest is Fixture {
    // ---------------------------------------------------------------- creating events

    function test_CreateEventStoresTerms() public view {
        BlockFestTickets.EventData memory e = tickets.eventInfo(eventId);
        assertEq(e.organiser, organiser);
        assertEq(e.startTime, START);
        assertEq(e.endTime, END);
        assertEq(e.maxPerWallet, WALLET_LIMIT);
        assertEq(e.name, "Block Party");
        assertFalse(e.cancelled);
        assertEq(tickets.tierInfo(eventId, GENERAL).supply, 10);
        assertEq(tickets.tierInfo(eventId, VIP).supply, 4);
    }

    function test_RevertWhen_CallerIsNotAnOrganiser() public {
        bytes32 role = tickets.ORGANISER_ROLE();
        BlockFestTickets.EventParams memory p = _params();
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, alice, role));
        vm.prank(alice);
        tickets.createEvent(p);
    }

    function test_RevertWhen_EventTermsAreInvalid() public {
        BlockFestTickets.EventParams memory p = _params();
        p.name = "";
        _expectInvalid(p);

        p = _params();
        p.startTime = uint64(block.timestamp);
        _expectInvalid(p);

        p = _params();
        p.endTime = p.startTime;
        _expectInvalid(p);

        p = _params();
        p.endTime = p.startTime + 30 days + 1;
        _expectInvalid(p);

        p = _params();
        p.maxPerWallet = 0;
        _expectInvalid(p);

        p = _params();
        p.general.supply = 0;
        p.vip.supply = 0;
        _expectInvalid(p);
    }

    function test_RevertWhen_BasePriceIsOutsideFloorAndCap() public {
        BlockFestTickets.EventParams memory p = _params();
        p.general.floorPrice = BASE + 1;
        vm.expectRevert(BlockFestTickets.InvalidTier.selector);
        vm.prank(organiser);
        tickets.createEvent(p);
    }

    function _expectInvalid(BlockFestTickets.EventParams memory p) private {
        vm.expectRevert(BlockFestTickets.InvalidEvent.selector);
        vm.prank(organiser);
        tickets.createEvent(p);
    }

    // ---------------------------------------------------------------- buying

    function test_BuyMintsAndEscrowsThePrice() public {
        uint256 price = tickets.quote(eventId, GENERAL);
        assertEq(price, (uint256(BASE) * 70) / 100);

        uint256 tokenId = _buy(alice);

        assertEq(tickets.ownerOf(tokenId), alice);
        assertEq(_paid(tokenId), price);
        assertEq(_escrow(), price);
        assertEq(_liability(), price);
        assertEq(address(tickets).balance, price);
        assertEq(tickets.tokenURI(tokenId), "ipfs://metadata");
        assertGt(tickets.quote(eventId, GENERAL), price);
    }

    function test_BuyReturnsChange() public {
        uint256 price = tickets.quote(eventId, GENERAL);
        hoax(alice, 1 ether);
        tickets.buyTicket{value: 1 ether}(eventId, GENERAL, price, noProof);
        assertEq(alice.balance, 1 ether - price);
        assertEq(address(tickets).balance, price);
    }

    function test_RevertWhen_PriceMovesAboveMax() public {
        uint256 oldPrice = tickets.quote(eventId, GENERAL);
        _buy(bob);
        uint256 newPrice = tickets.quote(eventId, GENERAL);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.PriceAboveMax.selector, newPrice, oldPrice));
        hoax(alice, 1 ether);
        tickets.buyTicket{value: 1 ether}(eventId, GENERAL, oldPrice, noProof);
    }

    function test_RevertWhen_Underpaid() public {
        uint256 price = tickets.quote(eventId, GENERAL);
        vm.expectRevert(
            abi.encodeWithSelector(BlockFestTickets.InsufficientPayment.selector, price, price - 1)
        );
        hoax(alice, 1 ether);
        tickets.buyTicket{value: price - 1}(eventId, GENERAL, price, noProof);
    }

    function test_WalletLimitCountsLifetimePurchases() public {
        uint256 first = _buy(alice);
        for (uint256 i = 1; i < WALLET_LIMIT; i++) {
            _buy(alice);
        }
        vm.prank(alice);
        tickets.refundTicket(first, 0);

        vm.expectRevert(
            abi.encodeWithSelector(BlockFestTickets.WalletLimitReached.selector, eventId, uint256(WALLET_LIMIT))
        );
        hoax(alice, 1 ether);
        tickets.buyTicket{value: 1 ether}(eventId, GENERAL, 1 ether, noProof);
    }

    function test_SoldOutUntilASeatIsRefunded() public {
        uint256 last;
        for (uint256 i = 0; i < 10; i++) {
            last = _buy(vm.addr(100 + i));
        }
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.SoldOut.selector, eventId, GENERAL));
        hoax(alice, 1 ether);
        tickets.buyTicket{value: 1 ether}(eventId, GENERAL, 1 ether, noProof);

        vm.prank(vm.addr(109));
        tickets.refundTicket(last, 0);
        _buy(alice);
        assertEq(tickets.tierInfo(eventId, GENERAL).sold, 10);
    }

    function test_RevertWhen_SaleIsClosed() public {
        vm.warp(START);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.SaleClosed.selector, eventId));
        hoax(alice, 1 ether);
        tickets.buyTicket{value: 1 ether}(eventId, GENERAL, 1 ether, noProof);
    }

    function test_RevertWhen_EventIsUnknown() public {
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.UnknownEvent.selector, 99));
        hoax(alice, 1 ether);
        tickets.buyTicket{value: 1 ether}(99, GENERAL, 1 ether, noProof);
    }

    function test_RevertWhen_TierIsNotOffered() public {
        BlockFestTickets.EventParams memory p = _params();
        p.vip.supply = 0;
        uint256 id = _create(p);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.TierNotOffered.selector, id, VIP));
        tickets.quote(id, VIP);
    }

    function test_FreeEventWorks() public {
        BlockFestTickets.EventParams memory p = _params();
        p.general = BlockFestTickets.TierConfig({basePrice: 0, floorPrice: 0, capPrice: 0, supply: 5});
        uint256 id = _create(p);
        vm.startPrank(alice);
        uint256 tokenId = tickets.buyTicket(id, GENERAL, 0, noProof);
        assertEq(tickets.refundTicket(tokenId, 0), 0);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- VIP list

    function test_VipBuysWithProof() public {
        (bytes32[] memory proof,) = _publishVipList();
        uint256 price = tickets.quote(eventId, VIP);
        hoax(alice, price);
        uint256 tokenId = tickets.buyTicket{value: price}(eventId, VIP, price, proof);
        assertTrue(tickets.ticketInfo(tokenId).tier == VIP);
        assertEq(tickets.tierInfo(eventId, VIP).sold, 1);
        assertEq(tickets.tierInfo(eventId, GENERAL).sold, 0);
    }

    function test_RevertWhen_SomeoneElseUsesAVipProof() public {
        (bytes32[] memory proof,) = _publishVipList();
        _expectNotVip(eventId, scanner, proof);
    }

    function test_RevertWhen_VipListIsNotPublished() public {
        _expectNotVip(eventId, alice, noProof);
    }

    function test_RevertWhen_ProofIsFromAnotherEvent() public {
        (bytes32[] memory proof, bytes32 root) = _publishVipList();
        uint256 other = _create(_params());
        vm.prank(organiser);
        tickets.setVipRoot(other, root);
        _expectNotVip(other, alice, proof);
    }

    /// @dev Same fixture as backend/test/crypto.test.js, so both sides agree on leaves, order and proofs.
    function test_VipLeavesAndProofsMatchSharedVectors() public {
        string memory json = vm.readFile("test/vectors/vip-vectors.json");
        address at = vm.parseJsonAddress(json, ".contract");
        address[] memory members = vm.parseJsonAddressArray(json, ".members");
        bytes32[] memory leaves = vm.parseJsonBytes32Array(json, ".leaves");
        bytes32 root = vm.parseJsonBytes32(json, ".root");
        uint256 id = vm.parseJsonUint(json, ".eventId");
        vm.etch(at, address(tickets).code);
        vm.chainId(vm.parseJsonUint(json, ".chainId"));

        for (uint256 i = 0; i < members.length; i++) {
            assertEq(BlockFestTickets(at).vipLeaf(id, members[i]), leaves[i]);
        }
        assertTrue(MerkleProof.verify(vm.parseJsonBytes32Array(json, ".proofOfFirst"), root, leaves[0]));
        assertTrue(MerkleProof.verify(vm.parseJsonBytes32Array(json, ".proofOfLast"), root, leaves[2]));
    }

    function _publishVipList() private returns (bytes32[] memory aliceProof, bytes32 root) {
        bytes32 bobLeaf = tickets.vipLeaf(eventId, bob);
        root = _pair(tickets.vipLeaf(eventId, alice), bobLeaf);
        aliceProof = new bytes32[](1);
        aliceProof[0] = bobLeaf;
        vm.prank(organiser);
        tickets.setVipRoot(eventId, root);
    }

    function _expectNotVip(uint256 id, address buyer, bytes32[] memory proof) private {
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.NotOnVipList.selector, id, buyer));
        hoax(buyer, 1 ether);
        tickets.buyTicket{value: 1 ether}(id, VIP, 1 ether, proof);
    }

    // ---------------------------------------------------------------- refunds

    function test_RefundSchedule() public view {
        assertEq(tickets.refundBps(START, START - 14 days), 9_000);
        assertEq(tickets.refundBps(START, START - 14 days + 1), 6_000);
        assertEq(tickets.refundBps(START, START - 7 days), 6_000);
        assertEq(tickets.refundBps(START, START - 7 days + 1), 3_000);
        assertEq(tickets.refundBps(START, START - 2 days), 3_000);
        assertEq(tickets.refundBps(START, START - 2 days + 1), 0);
        assertEq(tickets.refundBps(START, START + 1), 0);
    }

    function test_RefundScheduleMatchesSharedVectors() public view {
        string memory json = vm.readFile("test/vectors/pricing-vectors.json");
        uint256 start = vm.parseJsonUint(json, ".refundStartTime");
        uint256 count = vm.parseJsonUint(json, ".refundCount");
        for (uint256 i = 0; i < count; i++) {
            string memory at = string.concat(".refunds[", vm.toString(i), "]");
            uint256 time = vm.parseJsonUint(json, string.concat(at, ".at"));
            assertEq(tickets.refundBps(start, time), vm.parseJsonUint(json, string.concat(at, ".bps")));
        }
    }

    function test_RefundUsesThePricePaidNotTheCurrentPrice() public {
        uint256 tokenId = _buy(alice);
        uint256 paid = _paid(tokenId);
        _buy(bob);
        _buy(bob);

        assertEq(tickets.refundQuote(tokenId), (paid * 90) / 100);
        vm.prank(alice);
        uint256 amount = tickets.refundTicket(tokenId, 0);

        assertEq(amount, (paid * 90) / 100);
        assertEq(tickets.credits(alice), amount);
        assertEq(tickets.tierInfo(eventId, GENERAL).sold, 2);

        vm.prank(alice);
        tickets.withdraw(payable(alice));
        assertEq(alice.balance, amount);
        assertEq(tickets.totalCredits(), 0);
    }

    function test_RefundGoesToTheCurrentHolder() public {
        uint256 tokenId = _buy(alice);
        vm.prank(alice);
        tickets.transferFrom(alice, bob, tokenId);

        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.NotTicketHolder.selector, tokenId, alice));
        vm.prank(alice);
        tickets.refundTicket(tokenId, 0);

        vm.prank(bob);
        uint256 amount = tickets.refundTicket(tokenId, 0);
        assertEq(tickets.credits(bob), amount);
        assertEq(tickets.credits(alice), 0);
    }

    function test_RevertWhen_ApprovedOperatorRefunds() public {
        uint256 tokenId = _buy(alice);
        vm.prank(alice);
        tickets.setApprovalForAll(bob, true);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.NotTicketHolder.selector, tokenId, bob));
        vm.prank(bob);
        tickets.refundTicket(tokenId, 0);
    }

    function test_RevertWhen_RefundedTwice() public {
        uint256 tokenId = _buy(alice);
        vm.startPrank(alice);
        tickets.refundTicket(tokenId, 0);
        vm.expectRevert(abi.encodeWithSignature("ERC721NonexistentToken(uint256)", tokenId));
        tickets.refundTicket(tokenId, 0);
        vm.stopPrank();
    }

    function test_RevertWhen_RefundWindowHasClosed() public {
        uint256 tokenId = _buy(alice);
        vm.warp(START - 2 days + 1);
        assertEq(tickets.refundQuote(tokenId), 0);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.RefundWindowClosed.selector, tokenId));
        vm.prank(alice);
        tickets.refundTicket(tokenId, 0);
    }

    function test_RevertWhen_RefundDropsBelowMin() public {
        uint256 tokenId = _buy(alice);
        uint256 shown = tickets.refundQuote(tokenId);
        vm.warp(START - 14 days + 1);
        uint256 current = tickets.refundQuote(tokenId);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.RefundBelowMin.selector, current, shown));
        tickets.refundTicket(tokenId, shown);
        assertEq(tickets.refundTicket(tokenId, current), current);
        vm.stopPrank();
    }

    function test_CancellationRefundsInFullEvenAfterTheCutoff() public {
        uint256 tokenId = _buy(alice);
        uint256 paid = _paid(tokenId);
        vm.warp(START + 1);
        vm.prank(organiser);
        tickets.cancelEvent(eventId);
        vm.warp(START + 365 days);
        vm.prank(alice);
        assertEq(tickets.refundTicket(tokenId, 0), paid);
    }

    function test_CancelledEventIsClosedForSale() public {
        vm.prank(admin);
        tickets.cancelEvent(eventId);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.EventIsCancelled.selector, eventId));
        hoax(alice, 1 ether);
        tickets.buyTicket{value: 1 ether}(eventId, GENERAL, 1 ether, noProof);
    }

    function test_RevertWhen_StrangerCancels() public {
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.NotOrganiser.selector, eventId, alice));
        vm.prank(alice);
        tickets.cancelEvent(eventId);
    }

    function test_RevertWhen_CancellingAfterSettlement() public {
        vm.warp(tickets.settlementTime(eventId));
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.EventSettled.selector, eventId));
        vm.prank(organiser);
        tickets.cancelEvent(eventId);
    }

    function testFuzz_RefundNeverExceedsPaidAndEscrowStaysSolvent(uint256 secondsIn, uint8 buyers) public {
        uint256 count = bound(buyers, 1, 10);
        for (uint256 i = 0; i < count; i++) {
            _buy(vm.addr(100 + i));
        }
        vm.warp(NOW + bound(secondsIn, 0, 58 days));
        for (uint256 id = 1; id <= count; id++) {
            uint256 paid = _paid(id);
            vm.prank(vm.addr(99 + id));
            assertLe(tickets.refundTicket(id, 0), paid);
            assertGe(_escrow(), _liability());
        }
        assertEq(_liability(), 0);
        assertEq(address(tickets).balance, _escrow() + tickets.totalCredits());
    }

    // ---------------------------------------------------------------- proceeds

    function test_ProceedsUnlockAfterSettlementDelay() public {
        _buy(alice);
        uint256 escrow = _escrow();
        uint256 availableAt = tickets.settlementTime(eventId);

        vm.warp(availableAt - 1);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.ProceedsLocked.selector, eventId, availableAt));
        vm.prank(organiser);
        tickets.releaseProceeds(eventId);

        vm.warp(availableAt);
        vm.startPrank(organiser);
        assertEq(tickets.releaseProceeds(eventId), escrow);
        vm.expectRevert(BlockFestTickets.NothingToWithdraw.selector);
        tickets.releaseProceeds(eventId);
        tickets.withdraw(payable(organiser));
        vm.stopPrank();

        assertEq(organiser.balance, escrow);
        assertEq(address(tickets).balance, 0);
    }

    /// @dev Otherwise an organiser could announce a cancellation, keep up to 70% of the early returns and cancel.
    function test_CancelledEventPaysEverybodyBackAndTheOrganiserNothing() public {
        uint256 kept = _buy(alice);
        uint256 returned = _buy(bob);
        uint256 alicePaid = _paid(kept);
        uint256 bobPaid = _paid(returned);
        vm.startPrank(bob);
        tickets.refundTicket(returned, 0);
        vm.expectRevert(BlockFestTickets.NothingToWithdraw.selector);
        tickets.claimKeptShare(eventId);
        vm.stopPrank();

        vm.startPrank(organiser);
        tickets.cancelEvent(eventId);
        vm.warp(tickets.settlementTime(eventId));
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.EventIsCancelled.selector, eventId));
        tickets.releaseProceeds(eventId);
        vm.stopPrank();

        vm.startPrank(bob);
        tickets.claimKeptShare(eventId);
        assertEq(tickets.credits(bob), bobPaid);
        vm.expectRevert(BlockFestTickets.NothingToWithdraw.selector);
        tickets.claimKeptShare(eventId);
        vm.stopPrank();

        vm.prank(alice);
        assertEq(tickets.refundTicket(kept, alicePaid), alicePaid);
        assertEq(_escrow(), 0);
    }

    function test_RevertWhen_StrangerReleasesProceeds() public {
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.NotOrganiser.selector, eventId, alice));
        vm.prank(alice);
        tickets.releaseProceeds(eventId);
    }

    function test_RevertWhen_WithdrawingNothing() public {
        vm.expectRevert(BlockFestTickets.NothingToWithdraw.selector);
        vm.prank(alice);
        tickets.withdraw(payable(alice));
    }

    function test_RejectedWithdrawalKeepsTheCredit() public {
        uint256 tokenId = _buy(alice);
        vm.startPrank(alice);
        uint256 amount = tickets.refundTicket(tokenId, 0);

        // The ticket contract has no receive function, so it stands in for any wallet that rejects ether.
        vm.expectRevert(BlockFestTickets.EtherTransferFailed.selector);
        tickets.withdraw(payable(address(tickets)));
        assertEq(tickets.credits(alice), amount);

        tickets.withdraw(payable(bob));
        vm.stopPrank();
        assertEq(bob.balance, amount);
        assertEq(tickets.credits(alice), 0);
    }

    // ---------------------------------------------------------------- check-in

    function test_CheckInMarksTheTicketUsed() public {
        uint256 tokenId = _buy(alice);
        vm.warp(START);
        vm.prank(scanner);
        tickets.checkIn(tokenId, alice);
        assertTrue(tickets.ticketInfo(tokenId).used);
        assertEq(_liability(), _paid(tokenId));

        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.TicketAlreadyUsed.selector, tokenId));
        vm.prank(scanner);
        tickets.checkIn(tokenId, alice);
    }

    /// @dev The organiser checks every guest in without them, cancels and tries to collect.
    function test_CheckInsNeverPayTheOrganiserOfACancelledEvent() public {
        uint256 tokenId = _buy(alice);
        uint256 paid = _paid(tokenId);
        vm.warp(START - 12 hours);
        vm.startPrank(organiser);
        tickets.checkIn(tokenId, alice);
        tickets.cancelEvent(eventId);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.EventIsCancelled.selector, eventId));
        tickets.releaseProceeds(eventId);
        vm.stopPrank();

        assertEq(tickets.refundQuote(tokenId), paid);
        vm.prank(alice);
        assertEq(tickets.refundTicket(tokenId, paid), paid);
    }

    function test_RevertWhen_UsedTicketIsRefundedOrTransferred() public {
        uint256 tokenId = _buy(alice);
        vm.warp(START);
        vm.prank(scanner);
        tickets.checkIn(tokenId, alice);

        bytes memory used = abi.encodeWithSelector(BlockFestTickets.TicketAlreadyUsed.selector, tokenId);
        assertEq(tickets.refundQuote(tokenId), 0);
        vm.startPrank(alice);
        vm.expectRevert(used);
        tickets.refundTicket(tokenId, 0);
        vm.expectRevert(used);
        tickets.transferFrom(alice, bob, tokenId);

        vm.warp(uint256(END) + 1); // now it is only a souvenir
        tickets.transferFrom(alice, bob, tokenId);
        vm.stopPrank();
        assertEq(tickets.ownerOf(tokenId), bob);
    }

    function test_RevertWhen_TicketMovedBeforeCheckIn() public {
        uint256 tokenId = _buy(alice);
        vm.prank(alice);
        tickets.transferFrom(alice, bob, tokenId);
        vm.warp(START);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.NotTicketHolder.selector, tokenId, alice));
        vm.prank(scanner);
        tickets.checkIn(tokenId, alice);
    }

    function test_RevertWhen_ScannerIsNotAuthorised() public {
        uint256 tokenId = _buy(alice);
        vm.prank(organiser);
        tickets.setScanner(eventId, scanner, false);
        vm.warp(START);
        vm.expectRevert(abi.encodeWithSelector(BlockFestTickets.NotScanner.selector, eventId, scanner));
        vm.prank(scanner);
        tickets.checkIn(tokenId, alice);
    }

    function test_CheckInOnlyAroundTheEvent() public {
        uint256 tokenId = _buy(alice);
        bytes memory closed = abi.encodeWithSelector(BlockFestTickets.CheckInClosed.selector, eventId);

        vm.warp(START - 12 hours - 1);
        vm.expectRevert(closed);
        vm.prank(scanner);
        tickets.checkIn(tokenId, alice);

        vm.warp(uint256(END) + 1);
        vm.expectRevert(closed);
        vm.prank(scanner);
        tickets.checkIn(tokenId, alice);

        vm.warp(START - 12 hours);
        vm.prank(scanner);
        tickets.checkIn(tokenId, alice);
    }

    // ---------------------------------------------------------------- pause and reentrancy

    function test_PauseStopsSalesButNotRefunds() public {
        uint256 tokenId = _buy(alice);
        vm.prank(admin);
        tickets.pause();

        vm.expectRevert(Pausable.EnforcedPause.selector);
        hoax(bob, 1 ether);
        tickets.buyTicket{value: 1 ether}(eventId, GENERAL, 1 ether, noProof);

        vm.startPrank(alice);
        tickets.refundTicket(tokenId, 0);
        tickets.withdraw(payable(alice));
        vm.stopPrank();
    }

    function test_ReentrancyDuringMintIsBlocked() public {
        ReentrantBuyer buyer = new ReentrantBuyer(tickets, ReentrantBuyer.Attack.OnMint);
        uint256 price = tickets.quote(eventId, GENERAL);
        vm.deal(address(buyer), price);
        uint256 tokenId = buyer.buy(eventId, price);
        assertTrue(buyer.blocked());
        assertEq(tickets.ownerOf(tokenId), address(buyer));
        assertEq(_escrow(), price);
    }

    function test_ReentrancyDuringWithdrawIsBlocked() public {
        _buy(alice);
        ReentrantBuyer buyer = new ReentrantBuyer(tickets, ReentrantBuyer.Attack.OnWithdraw);
        uint256 price = tickets.quote(eventId, GENERAL);
        vm.deal(address(buyer), price);
        uint256 tokenId = buyer.buy(eventId, price);
        buyer.refundAndWithdraw(tokenId);
        assertTrue(buyer.blocked());
        assertEq(address(buyer).balance, (price * 90) / 100);
        assertEq(address(tickets).balance, _escrow());
    }

    function test_SupportsInterfaces() public view {
        assertTrue(tickets.supportsInterface(type(IERC721).interfaceId));
        assertTrue(tickets.supportsInterface(type(IAccessControl).interfaceId));
    }
}
