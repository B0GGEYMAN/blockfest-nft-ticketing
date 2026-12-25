// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Enumerable} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {PricingLib} from "./PricingLib.sol";

/// @title BlockFestTickets
/// @notice ERC-721 event tickets with dynamic pricing, a VIP allowlist, scheduled refunds and on-chain check-in.
/// @dev Money rules:
///      - Ticket payments sit in a per-event escrow until SETTLEMENT_DELAY after the event ends.
///      - `liability` is the sum of the prices paid for live tickets, used or not. It never exceeds
///        `escrow`, so a cancelled event can always pay every ticket back in full.
///      - `escrow - liability` is what early refunds left behind. It goes to the organiser after a normal
///        event, and back to the people who returned those tickets after a cancellation.
///      - Refunds and proceeds become withdrawable credits (pull payments). Only `withdraw` and the
///        change from `buyTicket` send ether out.
///      - address(this).balance >= totalCredits + sum(escrow). Equality holds unless ether is forced in.
contract BlockFestTickets is ERC721Enumerable, AccessControl, Pausable, ReentrancyGuard {
    enum Tier {
        General,
        Vip
    }

    struct TierConfig {
        uint96 basePrice;
        uint96 floorPrice;
        uint96 capPrice;
        uint32 supply; // zero means the tier is not offered
    }

    struct EventParams {
        string name;
        string metadataURI;
        uint64 startTime;
        uint64 endTime;
        uint32 maxPerWallet;
        TierConfig general;
        TierConfig vip;
    }

    struct EventData {
        address organiser;
        uint64 startTime;
        uint32 maxPerWallet;
        uint64 endTime;
        bool cancelled;
        bytes32 vipRoot;
        string name;
        string metadataURI;
    }

    struct TierData {
        uint96 basePrice;
        uint96 floorPrice;
        uint32 supply;
        uint32 sold; // live tickets; a refund puts the seat back on sale
        uint96 capPrice;
    }

    struct Ticket {
        uint64 eventId;
        Tier tier;
        bool used;
        uint96 paid;
    }

    struct Ledger {
        uint128 escrow;
        uint128 liability;
    }

    bytes32 public constant ORGANISER_ROLE = keccak256("ORGANISER_ROLE");

    uint256 public constant MAX_EVENT_DURATION = 30 days;
    uint256 public constant CHECK_IN_LEAD = 12 hours;
    uint256 public constant SETTLEMENT_DELAY = 3 days;
    uint256 public constant REFUND_CUTOFF = 2 days;
    uint256 private constant BPS = 10_000;

    uint256 public nextEventId = 1;
    uint256 public nextTokenId = 1;

    /// @notice Sum of all unclaimed credits.
    uint256 public totalCredits;
    /// @notice Ether an account can take out with `withdraw`.
    mapping(address account => uint256 amount) public credits;
    /// @notice Lifetime purchases per wallet and event. Refunds do not reset it.
    mapping(uint256 eventId => mapping(address buyer => uint256 count)) public purchases;
    /// @notice What an account gave up by returning tickets early.
    mapping(uint256 eventId => mapping(address account => uint256 amount)) public keptShares;
    /// @notice Scanner accounts the organiser authorised for an event.
    mapping(uint256 eventId => mapping(address account => bool allowed)) public isScanner;

    mapping(uint256 eventId => EventData) private _events;
    mapping(uint256 eventId => mapping(Tier tier => TierData)) private _tiers;
    mapping(uint256 eventId => Ledger) private _ledgers;
    mapping(uint256 tokenId => Ticket) private _tickets;

    event EventCreated(uint256 indexed eventId, address indexed organiser, uint64 startTime, string name);
    event VipRootSet(uint256 indexed eventId, bytes32 root);
    event ScannerSet(uint256 indexed eventId, address indexed scanner, bool allowed);
    event EventCancelled(uint256 indexed eventId, address indexed by);
    event TicketPurchased(
        uint256 indexed eventId, uint256 indexed tokenId, address indexed buyer, Tier tier, uint256 price
    );
    event TicketRefunded(uint256 indexed eventId, uint256 indexed tokenId, address indexed holder, uint256 amount);
    event TicketCheckedIn(uint256 indexed eventId, uint256 indexed tokenId, address indexed holder, address scanner);
    event KeptShareReturned(uint256 indexed eventId, address indexed account, uint256 amount);
    event ProceedsReleased(uint256 indexed eventId, address indexed organiser, uint256 amount);
    event Withdrawal(address indexed account, address indexed to, uint256 amount);

    error ZeroAddress();
    error InvalidEvent();
    error InvalidTier();
    error UnknownEvent(uint256 eventId);
    error NotOrganiser(uint256 eventId, address caller);
    error NotScanner(uint256 eventId, address caller);
    error NotTicketHolder(uint256 tokenId, address account);
    error EventIsCancelled(uint256 eventId);
    error EventSettled(uint256 eventId);
    error SaleClosed(uint256 eventId);
    error TierNotOffered(uint256 eventId, Tier tier);
    error SoldOut(uint256 eventId, Tier tier);
    error WalletLimitReached(uint256 eventId, uint256 limit);
    error NotOnVipList(uint256 eventId, address account);
    error PriceAboveMax(uint256 price, uint256 maxPrice);
    error InsufficientPayment(uint256 price, uint256 sent);
    error TicketAlreadyUsed(uint256 tokenId);
    error RefundWindowClosed(uint256 tokenId);
    error RefundBelowMin(uint256 amount, uint256 minAmount);
    error CheckInClosed(uint256 eventId);
    error ProceedsLocked(uint256 eventId, uint256 availableAt);
    error NothingToWithdraw();
    error EtherTransferFailed();

    modifier onlyOrganiser(uint256 eventId) {
        if (_existing(eventId).organiser != msg.sender) revert NotOrganiser(eventId, msg.sender);
        _;
    }

    /// @param admin Can grant ORGANISER_ROLE, pause sales and cancel events.
    /// @param initialOrganiser Optional first organiser; pass the zero address to skip.
    constructor(address admin, address initialOrganiser) ERC721("BlockFest Ticket", "BFT") {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        if (initialOrganiser != address(0)) _grantRole(ORGANISER_ROLE, initialOrganiser);
    }

    // ---------------------------------------------------------------- organisers

    /// @notice Create an event. Its dates, prices and metadata are fixed from here on, because buyers
    ///         rely on them for refunds; to reschedule, cancel and create a new event.
    function createEvent(EventParams calldata params)
        external
        whenNotPaused
        onlyRole(ORGANISER_ROLE)
        returns (uint256 eventId)
    {
        if (
            bytes(params.name).length == 0 || params.maxPerWallet == 0 || params.startTime <= block.timestamp
                || params.endTime <= params.startTime || params.endTime - params.startTime > MAX_EVENT_DURATION
                || (params.general.supply == 0 && params.vip.supply == 0)
        ) revert InvalidEvent();

        eventId = nextEventId++;
        EventData storage e = _events[eventId];
        e.organiser = msg.sender;
        e.startTime = params.startTime;
        e.endTime = params.endTime;
        e.maxPerWallet = params.maxPerWallet;
        e.name = params.name;
        e.metadataURI = params.metadataURI;
        _setTier(eventId, Tier.General, params.general);
        _setTier(eventId, Tier.Vip, params.vip);

        emit EventCreated(eventId, msg.sender, params.startTime, params.name);
    }

    /// @notice Publish the Merkle root of the VIP list. A zero root closes VIP sales.
    function setVipRoot(uint256 eventId, bytes32 root) external onlyOrganiser(eventId) {
        _events[eventId].vipRoot = root;
        emit VipRootSet(eventId, root);
    }

    function setScanner(uint256 eventId, address scanner, bool allowed) external onlyOrganiser(eventId) {
        if (scanner == address(0)) revert ZeroAddress();
        isScanner[eventId][scanner] = allowed;
        emit ScannerSet(eventId, scanner, allowed);
    }

    /// @notice Cancel an event, making every ticket, used or not, refundable at the full price paid.
    /// @dev Open to the organiser and the admin until the proceeds unlock.
    function cancelEvent(uint256 eventId) external {
        EventData storage e = _existing(eventId);
        if (e.organiser != msg.sender && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) {
            revert NotOrganiser(eventId, msg.sender);
        }
        if (e.cancelled) revert EventIsCancelled(eventId);
        if (block.timestamp >= settlementTime(eventId)) revert EventSettled(eventId);
        e.cancelled = true;
        emit EventCancelled(eventId, msg.sender);
    }

    /// @notice Move an event's proceeds into the organiser's credits.
    /// @dev Only once `settlementTime` has passed. A cancelled event pays its organiser nothing.
    function releaseProceeds(uint256 eventId) external onlyOrganiser(eventId) returns (uint256 amount) {
        if (_events[eventId].cancelled) revert EventIsCancelled(eventId);
        uint256 availableAt = settlementTime(eventId);
        if (block.timestamp < availableAt) revert ProceedsLocked(eventId, availableAt);
        amount = _ledgers[eventId].escrow;
        if (amount == 0) revert NothingToWithdraw();
        delete _ledgers[eventId];
        _credit(msg.sender, amount);
        emit ProceedsReleased(eventId, msg.sender, amount);
    }

    // ---------------------------------------------------------------- ticket holders

    /// @notice Buy one ticket at the current price. Ether above that price is returned in the same call.
    /// @param maxPrice The most the buyer accepts, in case the price moves before the transaction lands.
    /// @param proof Merkle proof for the VIP list; ignored for general tickets.
    function buyTicket(uint256 eventId, Tier tier, uint256 maxPrice, bytes32[] calldata proof)
        external
        payable
        whenNotPaused
        nonReentrant
        returns (uint256 tokenId)
    {
        _requireOnSale(eventId, tier);
        if (tier == Tier.Vip) {
            bytes32 root = _events[eventId].vipRoot;
            if (root == bytes32(0) || !MerkleProof.verifyCalldata(proof, root, vipLeaf(eventId, msg.sender))) {
                revert NotOnVipList(eventId, msg.sender);
            }
        }

        uint256 price = quote(eventId, tier);
        if (price > maxPrice) revert PriceAboveMax(price, maxPrice);
        if (msg.value < price) revert InsufficientPayment(price, msg.value);

        tokenId = _issue(eventId, tier, price);

        uint256 change = msg.value - price;
        if (change > 0) _sendEther(msg.sender, change);
    }

    /// @notice Burn a ticket for a refund, credited to its current holder. A used ticket is refundable only
    ///         after a cancellation, so checking guests in never gives the organiser a claim to their money.
    /// @dev The refund right travels with the ticket: whoever holds it is paid, based on the primary-sale
    ///      price, whatever was paid in a resale. Approved operators cannot refund.
    /// @param minAmount The least the holder accepts, in case the refund drops before the transaction lands.
    function refundTicket(uint256 tokenId, uint256 minAmount) external nonReentrant returns (uint256 amount) {
        if (_requireOwned(tokenId) != msg.sender) revert NotTicketHolder(tokenId, msg.sender);
        Ticket memory ticket = _tickets[tokenId];
        EventData storage e = _events[ticket.eventId];
        if (ticket.used && !e.cancelled) revert TicketAlreadyUsed(tokenId);

        uint256 bps = e.cancelled ? BPS : refundBps(e.startTime, block.timestamp);
        if (bps == 0) revert RefundWindowClosed(tokenId);
        amount = (uint256(ticket.paid) * bps) / BPS;
        if (amount < minAmount) revert RefundBelowMin(amount, minAmount);

        delete _tickets[tokenId]; // before the burn, because `_update` refuses to move a used ticket
        _burn(tokenId);
        _tiers[ticket.eventId][ticket.tier].sold -= 1;
        Ledger storage ledger = _ledgers[ticket.eventId];
        ledger.liability -= ticket.paid;
        ledger.escrow -= uint128(amount); // amount <= paid, a uint96
        if (amount < ticket.paid) keptShares[ticket.eventId][msg.sender] += ticket.paid - amount;
        _credit(msg.sender, amount);
        emit TicketRefunded(ticket.eventId, tokenId, msg.sender, amount);
    }

    /// @notice After a cancellation, collect what the caller gave up by returning tickets early.
    function claimKeptShare(uint256 eventId) external returns (uint256 amount) {
        if (_existing(eventId).cancelled) amount = keptShares[eventId][msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        keptShares[eventId][msg.sender] = 0;
        _ledgers[eventId].escrow -= uint128(amount); // at most what the caller paid, so it fits
        _credit(msg.sender, amount);
        emit KeptShareReturned(eventId, msg.sender, amount);
    }

    /// @notice Send all of the caller's credits to `to`.
    function withdraw(address payable to) external nonReentrant returns (uint256 amount) {
        if (to == address(0)) revert ZeroAddress();
        amount = credits[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        credits[msg.sender] = 0;
        totalCredits -= amount;
        _sendEther(to, amount);
        emit Withdrawal(msg.sender, to, amount);
    }

    // ---------------------------------------------------------------- check-in

    /// @notice Mark a ticket as used. It cannot be transferred until the event ends. No money moves.
    /// @param holder The holder the scanner verified; reverts if the ticket has since been transferred.
    function checkIn(uint256 tokenId, address holder) external {
        address owner = _requireOwned(tokenId);
        Ticket storage ticket = _tickets[tokenId];
        uint256 eventId = ticket.eventId;
        if (!canCheckIn(eventId, msg.sender)) revert NotScanner(eventId, msg.sender);
        if (owner != holder) revert NotTicketHolder(tokenId, holder);
        if (ticket.used) revert TicketAlreadyUsed(tokenId);

        EventData storage e = _events[eventId];
        if (e.cancelled) revert EventIsCancelled(eventId);
        if (block.timestamp + CHECK_IN_LEAD < e.startTime || block.timestamp > e.endTime) {
            revert CheckInClosed(eventId);
        }

        ticket.used = true;
        emit TicketCheckedIn(eventId, tokenId, holder, msg.sender);
    }

    // ---------------------------------------------------------------- admin

    /// @notice Stop purchases and new events. Refunds, withdrawals and check-in keep working.
    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // ---------------------------------------------------------------- views

    /// @notice Price of the next ticket in a tier at this block's timestamp.
    function quote(uint256 eventId, Tier tier) public view returns (uint256) {
        uint256 startTime = _existing(eventId).startTime;
        TierData storage t = _tiers[eventId][tier];
        if (t.supply == 0) revert TierNotOffered(eventId, tier);
        uint256 timeLeft = startTime > block.timestamp ? startTime - block.timestamp : 0;
        return PricingLib.price(t.basePrice, t.floorPrice, t.capPrice, t.sold, t.supply, timeLeft);
    }

    /// @notice Share of the paid price refundable at `at`, in basis points.
    ///         14+ days before the start: 90%. 7+ days: 60%. 2+ days: 30%. Later: nothing.
    function refundBps(uint256 startTime, uint256 at) public pure returns (uint256) {
        if (at + REFUND_CUTOFF > startTime) return 0;
        uint256 timeLeft = startTime - at;
        if (timeLeft >= 14 days) return 9_000;
        if (timeLeft >= 7 days) return 6_000;
        return 3_000;
    }

    /// @notice What `refundTicket` would credit right now; zero if the ticket is not refundable.
    function refundQuote(uint256 tokenId) external view returns (uint256) {
        _requireOwned(tokenId);
        Ticket memory ticket = _tickets[tokenId];
        EventData storage e = _events[ticket.eventId];
        if (ticket.used && !e.cancelled) return 0;
        uint256 bps = e.cancelled ? BPS : refundBps(e.startTime, block.timestamp);
        return (uint256(ticket.paid) * bps) / BPS;
    }

    /// @notice VIP Merkle leaf. Binds chain, contract, event and wallet so a proof works nowhere else.
    /// @dev Hashed twice so a leaf can never be confused with an inner node.
    function vipLeaf(uint256 eventId, address account) public view returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(block.chainid, address(this), eventId, account))));
    }

    /// @notice When an event's proceeds unlock and it can no longer be cancelled.
    function settlementTime(uint256 eventId) public view returns (uint256) {
        return uint256(_existing(eventId).endTime) + SETTLEMENT_DELAY;
    }

    function canCheckIn(uint256 eventId, address account) public view returns (bool) {
        return isScanner[eventId][account] || _existing(eventId).organiser == account;
    }

    function eventInfo(uint256 eventId) external view returns (EventData memory) {
        return _existing(eventId);
    }

    function tierInfo(uint256 eventId, Tier tier) external view returns (TierData memory) {
        _existing(eventId);
        return _tiers[eventId][tier];
    }

    function ledgerInfo(uint256 eventId) external view returns (Ledger memory) {
        _existing(eventId);
        return _ledgers[eventId];
    }

    function ticketInfo(uint256 tokenId) external view returns (Ticket memory) {
        _requireOwned(tokenId);
        return _tickets[tokenId];
    }

    /// @notice Every ticket of an event shares the event's metadata document.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return _events[_tickets[tokenId].eventId].metadataURI;
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721Enumerable, AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }

    // ---------------------------------------------------------------- internals

    function _existing(uint256 eventId) private view returns (EventData storage e) {
        e = _events[eventId];
        if (e.organiser == address(0)) revert UnknownEvent(eventId);
    }

    function _setTier(uint256 eventId, Tier tier, TierConfig calldata config) private {
        if (config.supply == 0) return;
        if (config.floorPrice > config.basePrice || config.basePrice > config.capPrice) revert InvalidTier();
        TierData storage t = _tiers[eventId][tier];
        t.basePrice = config.basePrice;
        t.floorPrice = config.floorPrice;
        t.capPrice = config.capPrice;
        t.supply = config.supply;
    }

    function _requireOnSale(uint256 eventId, Tier tier) private view {
        EventData storage e = _existing(eventId);
        if (e.cancelled) revert EventIsCancelled(eventId);
        if (block.timestamp >= e.startTime) revert SaleClosed(eventId);
        TierData storage t = _tiers[eventId][tier];
        if (t.supply == 0) revert TierNotOffered(eventId, tier);
        if (t.sold >= t.supply) revert SoldOut(eventId, tier);
        if (purchases[eventId][msg.sender] >= e.maxPerWallet) revert WalletLimitReached(eventId, e.maxPerWallet);
    }

    /// @dev All state is written before `_safeMint` can call back into the buyer.
    function _issue(uint256 eventId, Tier tier, uint256 price) private returns (uint256 tokenId) {
        tokenId = nextTokenId++;
        purchases[eventId][msg.sender] += 1;
        _tiers[eventId][tier].sold += 1;
        // `price` is clamped to a uint96 cap, and event ids count up from one, so neither cast truncates.
        _tickets[tokenId] = Ticket({eventId: uint64(eventId), tier: tier, used: false, paid: uint96(price)});
        Ledger storage ledger = _ledgers[eventId];
        ledger.escrow += uint128(price);
        ledger.liability += uint128(price);
        emit TicketPurchased(eventId, tokenId, msg.sender, tier, price);
        _safeMint(msg.sender, tokenId);
    }

    /// @dev Until the event ends, a used ticket stays with its guest, so it cannot be sold as if it were still valid.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        Ticket memory ticket = _tickets[tokenId];
        if (ticket.used && block.timestamp <= _events[ticket.eventId].endTime) revert TicketAlreadyUsed(tokenId);
        return super._update(to, tokenId, auth);
    }

    function _credit(address account, uint256 amount) private {
        credits[account] += amount;
        totalCredits += amount;
    }

    function _sendEther(address to, uint256 amount) private {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert EtherTransferFailed();
    }
}
