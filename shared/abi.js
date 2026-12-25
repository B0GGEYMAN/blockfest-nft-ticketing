// The only copy of the contract interface, in ethers' human-readable format.
// backend/test/abi.test.js compares it with BlockFestTickets.sol.
// Struct fields are in declaration order, because decoding is positional.

const TIER_CONFIG = 'tuple(uint96 basePrice, uint96 floorPrice, uint96 capPrice, uint32 supply)';

export const BLOCKFEST_ABI = [
  // Organisers
  `function createEvent(tuple(string name, string metadataURI, uint64 startTime, uint64 endTime, uint32 maxPerWallet, ${TIER_CONFIG} general, ${TIER_CONFIG} vip) params) returns (uint256 eventId)`,
  'function setVipRoot(uint256 eventId, bytes32 root)',
  'function setScanner(uint256 eventId, address scanner, bool allowed)',
  'function cancelEvent(uint256 eventId)',
  'function releaseProceeds(uint256 eventId) returns (uint256 amount)',

  // Ticket holders
  'function buyTicket(uint256 eventId, uint8 tier, uint256 maxPrice, bytes32[] proof) payable returns (uint256 tokenId)',
  'function refundTicket(uint256 tokenId, uint256 minAmount) returns (uint256 amount)',
  'function claimKeptShare(uint256 eventId) returns (uint256 amount)',
  'function withdraw(address to) returns (uint256 amount)',

  // Door
  'function checkIn(uint256 tokenId, address holder)',
  'function canCheckIn(uint256 eventId, address account) view returns (bool)',
  'function isScanner(uint256 eventId, address account) view returns (bool)',

  // Admin
  'function pause()',
  'function unpause()',

  // Views
  'function quote(uint256 eventId, uint8 tier) view returns (uint256)',
  'function refundBps(uint256 startTime, uint256 at) pure returns (uint256)',
  'function refundQuote(uint256 tokenId) view returns (uint256)',
  'function vipLeaf(uint256 eventId, address account) view returns (bytes32)',
  'function settlementTime(uint256 eventId) view returns (uint256)',
  'function eventInfo(uint256 eventId) view returns (tuple(address organiser, uint64 startTime, uint32 maxPerWallet, uint64 endTime, bool cancelled, bytes32 vipRoot, string name, string metadataURI))',
  'function tierInfo(uint256 eventId, uint8 tier) view returns (tuple(uint96 basePrice, uint96 floorPrice, uint32 supply, uint32 sold, uint96 capPrice))',
  'function ledgerInfo(uint256 eventId) view returns (tuple(uint128 escrow, uint128 liability))',
  'function ticketInfo(uint256 tokenId) view returns (tuple(uint64 eventId, uint8 tier, bool used, uint96 paid))',
  'function nextEventId() view returns (uint256)',
  'function nextTokenId() view returns (uint256)',
  'function totalCredits() view returns (uint256)',
  'function credits(address account) view returns (uint256)',
  'function keptShares(uint256 eventId, address account) view returns (uint256)',
  'function purchases(uint256 eventId, address buyer) view returns (uint256)',
  'function ORGANISER_ROLE() view returns (bytes32)',
  'function MAX_EVENT_DURATION() view returns (uint256)',
  'function CHECK_IN_LEAD() view returns (uint256)',
  'function SETTLEMENT_DELAY() view returns (uint256)',
  'function REFUND_CUTOFF() view returns (uint256)',
  'function tokenURI(uint256 tokenId) view returns (string)',
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',

  // Inherited from OpenZeppelin
  'function hasRole(bytes32 role, address account) view returns (bool)',
  'function grantRole(bytes32 role, address account)',
  'function paused() view returns (bool)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function balanceOf(address owner) view returns (uint256)',
  'function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)',

  'event EventCreated(uint256 indexed eventId, address indexed organiser, uint64 startTime, string name)',
  'event VipRootSet(uint256 indexed eventId, bytes32 root)',
  'event ScannerSet(uint256 indexed eventId, address indexed scanner, bool allowed)',
  'event EventCancelled(uint256 indexed eventId, address indexed by)',
  'event TicketPurchased(uint256 indexed eventId, uint256 indexed tokenId, address indexed buyer, uint8 tier, uint256 price)',
  'event TicketRefunded(uint256 indexed eventId, uint256 indexed tokenId, address indexed holder, uint256 amount)',
  'event TicketCheckedIn(uint256 indexed eventId, uint256 indexed tokenId, address indexed holder, address scanner)',
  'event KeptShareReturned(uint256 indexed eventId, address indexed account, uint256 amount)',
  'event ProceedsReleased(uint256 indexed eventId, address indexed organiser, uint256 amount)',
  'event Withdrawal(address indexed account, address indexed to, uint256 amount)',

  'error ZeroAddress()',
  'error InvalidEvent()',
  'error InvalidTier()',
  'error UnknownEvent(uint256 eventId)',
  'error NotOrganiser(uint256 eventId, address caller)',
  'error NotScanner(uint256 eventId, address caller)',
  'error NotTicketHolder(uint256 tokenId, address account)',
  'error EventIsCancelled(uint256 eventId)',
  'error EventSettled(uint256 eventId)',
  'error SaleClosed(uint256 eventId)',
  'error TierNotOffered(uint256 eventId, uint8 tier)',
  'error SoldOut(uint256 eventId, uint8 tier)',
  'error WalletLimitReached(uint256 eventId, uint256 limit)',
  'error NotOnVipList(uint256 eventId, address account)',
  'error PriceAboveMax(uint256 price, uint256 maxPrice)',
  'error InsufficientPayment(uint256 price, uint256 sent)',
  'error TicketAlreadyUsed(uint256 tokenId)',
  'error RefundWindowClosed(uint256 tokenId)',
  'error RefundBelowMin(uint256 amount, uint256 minAmount)',
  'error CheckInClosed(uint256 eventId)',
  'error ProceedsLocked(uint256 eventId, uint256 availableAt)',
  'error NothingToWithdraw()',
  'error EtherTransferFailed()',
  'error EnforcedPause()',
  'error AccessControlUnauthorizedAccount(address account, bytes32 neededRole)',
  'error ERC721NonexistentToken(uint256 tokenId)',
];

/** Matches the Solidity `Tier` enum. */
export const TIER = Object.freeze({ GENERAL: 0, VIP: 1 });
