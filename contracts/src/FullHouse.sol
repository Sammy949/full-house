// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";

/// @notice EIP-3009 (USDC-style) signed transfers. tUSD8 on Aevum implements this.
interface IERC3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title FullHouse
/// @notice Group bookings where everyone pays their own share. Each share moves into escrow when it is
///         paid. The venue is paid the full amount in the same transaction as the last share, or, if the
///         venue's hold window runs out first, everyone is refunded.
/// @dev Every money movement into this contract is an EIP-3009 `receiveWithAuthorization` signed by the
///      payer, with a nonce that this contract derives from what the payer agreed to. A relayer can submit
///      a signature but cannot redirect it to another booking, another price or another venue.
///      No owner, no admin, no upgrade, no pause. The token is immutable.
contract FullHouse is ReentrancyGuard, EIP712, Nonces {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ types

    struct Venue {
        address admin; // may update the venue
        address payout; // where confirmed bookings are paid
        uint32 holdWindow; // seconds a booking may stay open
        bool allowBackstop; // organiser may cover missing seats
        bool active; // accepts new bookings
        string name;
    }

    enum Status {
        None,
        Open,
        Confirmed,
        Expired,
        Cancelled
    }

    struct Booking {
        uint256 venueId;
        address organiser;
        uint96 seatPrice; // token base units
        uint8 seats; // total seats
        uint8 paidSeats; // seats paid so far (kept as history after a refund)
        uint8 backstopSeats; // seats the organiser covered with coverRemaining
        uint8 iouSeats; // backstop seats already tagged to a debtor
        bool allowBackstop; // snapshot of the venue's setting at creation
        Status status;
        uint64 deadline; // seats can be paid while block.timestamp < deadline
        bytes32 ref; // the venue's reference (table, slot, event), opaque
        address payout; // snapshot of the venue's payout at creation: where this booking is paid
        bytes32 bookingHash; // hash of every term above that was fixed at creation; see bookingHashOf
    }

    /// @notice What a payer signs, minus `to` (always this contract), `value` and `nonce` (both derived here).
    struct Auth {
        address from;
        uint256 validAfter;
        uint256 validBefore;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    /// @notice What can be done with a signed Action instead of a transaction from the signer.
    enum ActionKind {
        CancelSeat,
        CancelBooking,
        AssignIou
    }

    /// @notice An EIP-712 message signed by a payer or organiser, submitted by anyone (usually the relayer),
    ///         so people with no gas token can still take their money back or tag who owes them.
    /// @dev `debtor` and `seats` are only used by AssignIou and must be zero otherwise. `nonce` is the
    ///      signer's next sequential nonce (`nonces(signer)`); using it invalidates every older signed action.
    struct Action {
        ActionKind kind;
        uint256 bookingId;
        bytes32 bookingHash;
        address signer;
        address debtor;
        uint8 seats;
        uint256 nonce;
        uint256 deadline;
    }

    bytes32 public constant ACTION_TYPEHASH = keccak256(
        "Action(uint8 kind,uint256 bookingId,bytes32 bookingHash,address signer,address debtor,uint8 seats,uint256 nonce,uint256 deadline)"
    );

    // ------------------------------------------------------------------ constants

    uint32 public constant MIN_HOLD_WINDOW = 1 minutes;
    uint32 public constant MAX_HOLD_WINDOW = 24 hours;
    uint8 public constant MIN_SEATS = 2;
    uint8 public constant MAX_SEATS = 16;
    uint256 public constant MAX_VENUE_NAME = 64;

    // ------------------------------------------------------------------ storage

    IERC20 public immutable token;

    uint256 public venueCount;
    uint256 public bookingCount;

    mapping(uint256 venueId => Venue) private _venues;
    mapping(uint256 bookingId => Booking) private _bookings;
    mapping(uint256 bookingId => mapping(address payer => uint8 seats)) public seatsHeld;
    mapping(uint256 bookingId => address[]) private _payers;
    /// @notice Bumped when a payer cancels, so their next seat signature uses a fresh nonce.
    mapping(uint256 bookingId => mapping(address payer => uint32)) public payAttempt;
    mapping(address account => uint256 amount) public refundCredit;
    mapping(uint256 bookingId => mapping(address debtor => uint256 amount)) public iou;
    /// @notice Everything ever assigned to a debtor on a booking. Only grows, so each settle nonce is unique.
    mapping(uint256 bookingId => mapping(address debtor => uint256 amount)) public iouAssigned;

    // ------------------------------------------------------------------ events

    event VenueRegistered(uint256 indexed venueId, address indexed admin, address payout, uint32 holdWindow, bool allowBackstop, string name);
    event VenueUpdated(uint256 indexed venueId, address payout, uint32 holdWindow, bool allowBackstop, bool active);
    event BookingCreated(
        uint256 indexed bookingId,
        uint256 indexed venueId,
        address indexed organiser,
        uint96 seatPrice,
        uint8 seats,
        uint64 deadline,
        bytes32 ref
    );
    event SeatPaid(uint256 indexed bookingId, address indexed payer, uint8 paidSeats);
    event SeatCancelled(uint256 indexed bookingId, address indexed payer, uint8 paidSeats);
    event BookingConfirmed(uint256 indexed bookingId, address indexed payout, uint256 amount);
    event BookingExpired(uint256 indexed bookingId);
    event BookingCancelled(uint256 indexed bookingId);
    event Refunded(uint256 indexed bookingId, address indexed payer, uint256 amount);
    event RefundCredited(uint256 indexed bookingId, address indexed payer, uint256 amount);
    event RefundClaimed(address indexed account, uint256 amount);
    event BackstopCovered(uint256 indexed bookingId, address indexed organiser, uint8 seats, uint256 amount);
    event IouRecorded(uint256 indexed bookingId, address indexed debtor, uint8 seats, uint256 amount);
    event ActionExecuted(address indexed signer, ActionKind indexed kind, uint256 indexed bookingId, uint256 nonce);
    event IouSettled(uint256 indexed bookingId, address indexed debtor, address indexed organiser, uint256 amount);

    // ------------------------------------------------------------------ errors

    error ZeroAddress();
    error BadHoldWindow();
    error BadName();
    error NotVenueAdmin();
    error UnknownVenue();
    error VenueInactive();
    error BadSeats();
    error ZeroPrice();
    error AlreadyCreated();
    error NotOpen();
    error DeadlinePassed();
    error DeadlineNotReached();
    error AlreadyPaid();
    error Full();
    error NothingToCancel();
    error NotOrganiser();
    error OrganiserMustCancelBooking();
    error BackstopNotAllowed();
    error NotBackstopped();
    error TooManyIouSeats();
    error BadDebtor();
    error NoIou();
    error NothingToClaim();
    error ActionExpired();
    error BadActionSignature();
    error BadActionParams();
    error BookingMismatch();

    constructor(IERC20 token_) EIP712("FullHouse", "1") {
        if (address(token_) == address(0)) revert ZeroAddress();
        token = token_;
    }

    // ================================================================== venues

    /// @notice Register a venue. The caller becomes its admin.
    function registerVenue(address payout, uint32 holdWindow, bool allowBackstop, string calldata name)
        external
        returns (uint256 venueId)
    {
        if (payout == address(0)) revert ZeroAddress();
        _checkHoldWindow(holdWindow);
        if (bytes(name).length == 0 || bytes(name).length > MAX_VENUE_NAME) revert BadName();
        venueId = ++venueCount;
        _venues[venueId] = Venue(msg.sender, payout, holdWindow, allowBackstop, true, name);
        emit VenueRegistered(venueId, msg.sender, payout, holdWindow, allowBackstop, name);
    }

    /// @notice Change a venue's terms. Applies only to bookings created afterwards: every booking's terms,
    ///         including where it is paid, are fixed when it is created.
    function updateVenue(uint256 venueId, address payout, uint32 holdWindow, bool allowBackstop, bool active) external {
        Venue storage v = _venues[venueId];
        if (v.admin != msg.sender) revert NotVenueAdmin();
        if (payout == address(0)) revert ZeroAddress();
        _checkHoldWindow(holdWindow);
        v.payout = payout;
        v.holdWindow = holdWindow;
        v.allowBackstop = allowBackstop;
        v.active = active;
        emit VenueUpdated(venueId, payout, holdWindow, allowBackstop, active);
    }

    // ================================================================== bookings

    /// @notice Open a booking and pay the organiser's own seat in the same call.
    /// @dev The organiser signs a ReceiveWithAuthorization for `seatPrice` with
    ///      nonce = createNonce(organiser, venueId, seatPrice, seats, ref, salt). The nonce commits to every
    ///      term, so a relayer cannot reuse the signature to open a different booking.
    function createBooking(
        uint256 venueId,
        uint96 seatPrice,
        uint8 seats,
        bytes32 ref,
        bytes32 salt,
        Auth calldata a
    ) external nonReentrant returns (uint256 bookingId) {
        Venue storage v = _venues[venueId];
        if (v.admin == address(0)) revert UnknownVenue();
        if (!v.active) revert VenueInactive();
        if (seats < MIN_SEATS || seats > MAX_SEATS) revert BadSeats();
        if (seatPrice == 0) revert ZeroPrice();
        if (a.from == address(0)) revert ZeroAddress();

        // The nonce binds the venue's current payout, hold window and backstop setting (see createNonce):
        // computed before any state changes so a venue update between signing and now makes it mismatch.
        bytes32 nonce = createNonce(a.from, venueId, seatPrice, seats, ref, salt);

        bookingId = ++bookingCount;
        uint64 deadline = uint64(block.timestamp) + v.holdWindow;
        _bookings[bookingId] = Booking({
            venueId: venueId,
            organiser: a.from,
            seatPrice: seatPrice,
            seats: seats,
            paidSeats: 1,
            backstopSeats: 0,
            iouSeats: 0,
            allowBackstop: v.allowBackstop,
            status: Status.Open,
            deadline: deadline,
            ref: ref,
            payout: v.payout,
            bookingHash: bytes32(0)
        });
        Booking storage b = _bookings[bookingId];
        b.bookingHash = bookingHashOf(b, nonce);
        seatsHeld[bookingId][a.from] = 1;
        _payers[bookingId].push(a.from);

        emit BookingCreated(bookingId, venueId, a.from, seatPrice, seats, deadline, ref);
        emit SeatPaid(bookingId, a.from, 1);

        // Reverts (and undoes everything above) if this exact signature was already used.
        _pull(a, seatPrice, nonce);
    }

    /// @notice Pay one seat. If it is the last one, the venue is paid in this same transaction.
    /// @dev The payer signs a ReceiveWithAuthorization for the booking's seatPrice with
    ///      nonce = seatNonce(bookingId, payer). Anyone may submit it.
    function paySeat(uint256 bookingId, Auth calldata a) external nonReentrant {
        Booking storage b = _bookings[bookingId];
        _requireOpen(b);
        if (seatsHeld[bookingId][a.from] != 0) revert AlreadyPaid();
        if (b.paidSeats >= b.seats) revert Full(); // unreachable while Open; kept as a guard

        bytes32 nonce = seatNonce(bookingId, a.from);
        seatsHeld[bookingId][a.from] = 1;
        _payers[bookingId].push(a.from);
        uint8 paid = ++b.paidSeats;
        emit SeatPaid(bookingId, a.from, paid);

        _pull(a, b.seatPrice, nonce);
        if (paid == b.seats) _confirm(bookingId, b);
    }

    /// @notice A payer takes their share back before the booking is full. Their seat reopens.
    function cancelSeat(uint256 bookingId) external nonReentrant {
        _cancelSeat(bookingId, msg.sender);
    }

    /// @notice The organiser calls the booking off before it is full. Everyone is refunded.
    function cancelBooking(uint256 bookingId) external nonReentrant {
        _cancelBooking(bookingId, msg.sender);
    }

    /// @notice After the deadline, anyone can close an unfilled booking. Everyone is refunded.
    function expire(uint256 bookingId) external nonReentrant {
        Booking storage b = _bookings[bookingId];
        if (b.status != Status.Open) revert NotOpen();
        if (block.timestamp < b.deadline) revert DeadlineNotReached();
        b.status = Status.Expired;
        emit BookingExpired(bookingId);
        _refundAll(bookingId, b);
    }

    // ================================================================== backstop and IOUs

    /// @notice The organiser pays every unpaid seat in one signature and the booking confirms.
    /// @dev The organiser signs a ReceiveWithAuthorization for (seats - paidSeats) * seatPrice with
    ///      nonce = coverNonce(bookingId, paidSeats). Binding paidSeats means a signature made for
    ///      "2 seats missing" can't be used after the count changes.
    function coverRemaining(uint256 bookingId, Auth calldata a) external nonReentrant {
        Booking storage b = _bookings[bookingId];
        _requireOpen(b);
        if (!b.allowBackstop) revert BackstopNotAllowed();
        if (a.from != b.organiser) revert NotOrganiser();

        uint8 missing = b.seats - b.paidSeats;
        uint256 amount = uint256(missing) * b.seatPrice;
        bytes32 nonce = coverNonce(bookingId, b.paidSeats);

        seatsHeld[bookingId][a.from] += missing;
        b.paidSeats = b.seats;
        b.backstopSeats = missing;
        emit BackstopCovered(bookingId, a.from, missing, amount);

        _pull(a, amount, nonce);
        _confirm(bookingId, b);
    }

    /// @notice After covering, the organiser records who owes them for which seats. This is a record,
    ///         not enforceable debt: the debtor settles it voluntarily with settleIou.
    function assignIou(uint256 bookingId, address debtor, uint8 seatsCount) external nonReentrant {
        _assignIou(bookingId, msg.sender, debtor, seatsCount);
    }

    /// @notice The debtor pays what they owe the organiser, gaslessly. Clears the IOU in full.
    /// @dev The debtor signs a ReceiveWithAuthorization for iou[bookingId][debtor] with
    ///      nonce = iouNonce(bookingId, debtor), which changes whenever more is assigned to them.
    function settleIou(uint256 bookingId, Auth calldata a) external nonReentrant {
        Booking storage b = _bookings[bookingId];
        uint256 amount = iou[bookingId][a.from];
        if (amount == 0) revert NoIou();

        bytes32 nonce = iouNonce(bookingId, a.from);
        iou[bookingId][a.from] = 0;
        emit IouSettled(bookingId, a.from, b.organiser, amount);
        _pull(a, amount, nonce);
        token.safeTransfer(b.organiser, amount);
    }

    // ================================================================== signed actions

    /// @notice Run cancelSeat, cancelBooking or assignIou on behalf of `act.signer`, who signed `act` (EIP-712).
    ///         Anyone may submit it. The signer's checks are exactly those of the direct call.
    /// @dev Signature checked with SignatureChecker, so EIP-1271 smart accounts can sign too.
    function executeAction(Action calldata act, bytes calldata signature) external nonReentrant {
        if (block.timestamp > act.deadline) revert ActionExpired();
        if (act.kind != ActionKind.AssignIou && (act.debtor != address(0) || act.seats != 0)) revert BadActionParams();
        if (act.bookingHash != _bookings[act.bookingId].bookingHash) revert BookingMismatch();
        if (!SignatureChecker.isValidSignatureNow(act.signer, actionDigest(act), signature)) {
            revert BadActionSignature();
        }
        _useCheckedNonce(act.signer, act.nonce);
        emit ActionExecuted(act.signer, act.kind, act.bookingId, act.nonce);

        if (act.kind == ActionKind.CancelSeat) _cancelSeat(act.bookingId, act.signer);
        else if (act.kind == ActionKind.CancelBooking) _cancelBooking(act.bookingId, act.signer);
        else _assignIou(act.bookingId, act.signer, act.debtor, act.seats);
    }

    /// @notice The EIP-712 digest a wallet signs for `act` (domain: name "FullHouse", version "1").
    function actionDigest(Action calldata act) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    ACTION_TYPEHASH,
                    act.kind,
                    act.bookingId,
                    act.bookingHash,
                    act.signer,
                    act.debtor,
                    act.seats,
                    act.nonce,
                    act.deadline
                )
            )
        );
    }

    // solhint-disable-next-line func-name-mixedcase
    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ================================================================== refund fallback

    /// @notice Pays out a refund that could not be pushed earlier. Anyone may call it (a relayer, for a
    ///         payer with no gas); the money always goes to `account`.
    function claimRefund(address account) external nonReentrant {
        uint256 amount = refundCredit[account];
        if (amount == 0) revert NothingToClaim();
        refundCredit[account] = 0;
        token.safeTransfer(account, amount);
        emit RefundClaimed(account, amount);
    }

    // ================================================================== views

    function getVenue(uint256 venueId) external view returns (Venue memory) {
        return _venues[venueId];
    }

    function getBooking(uint256 bookingId) external view returns (Booking memory) {
        return _bookings[bookingId];
    }

    /// @notice Current payers of a booking (cancelled payers are removed). At most MAX_SEATS entries.
    function payersOf(uint256 bookingId) external view returns (address[] memory) {
        return _payers[bookingId];
    }

    /// @notice The nonce an organiser signs to open a booking with these exact terms, at the venue's CURRENT
    ///         payout, hold window and backstop setting. If the venue changes any of them before the booking is
    ///         created, the signature no longer matches and createBooking reverts.
    function createNonce(
        address organiser,
        uint256 venueId,
        uint96 seatPrice,
        uint8 seats,
        bytes32 ref,
        bytes32 salt
    ) public view returns (bytes32) {
        Venue storage v = _venues[venueId];
        bytes32 venueTerms = keccak256(abi.encode(venueId, v.payout, v.holdWindow, v.allowBackstop));
        return keccak256(
            abi.encode("FullHouse.create", block.chainid, address(this), organiser, venueTerms, seatPrice, seats, ref, salt)
        );
    }

    /// @dev The hash of a booking's fixed terms plus the organiser's one-time create nonce (so two bookings with
    ///      identical terms still differ). Seat, backstop and IOU signatures and signed actions all bind to it, so
    ///      a signature is for exactly one booking. A booking id that doesn't exist yet has hash 0, so a signature
    ///      made in advance for it can never become valid.
    function bookingHashOf(Booking storage b, bytes32 createNonce_) private view returns (bytes32) {
        return keccak256(
            abi.encode(
                b.organiser, b.venueId, b.payout, b.seatPrice, b.seats, b.ref, b.deadline, b.allowBackstop, createNonce_
            )
        );
    }

    /// @notice The nonce `payer` signs to pay a seat in `bookingId` (changes after they cancel).
    function seatNonce(uint256 bookingId, address payer) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                "FullHouse.seat",
                block.chainid,
                address(this),
                bookingId,
                _bookings[bookingId].bookingHash,
                payer,
                payAttempt[bookingId][payer]
            )
        );
    }

    /// @notice The nonce the organiser signs to cover the rest while `paidSeats` seats are paid.
    function coverNonce(uint256 bookingId, uint8 paidSeats) public view returns (bytes32) {
        return keccak256(
            abi.encode("FullHouse.cover", block.chainid, address(this), bookingId, _bookings[bookingId].bookingHash, paidSeats)
        );
    }

    /// @notice The nonce a debtor signs to settle what they currently owe on `bookingId`.
    function iouNonce(uint256 bookingId, address debtor) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                "FullHouse.iou",
                block.chainid,
                address(this),
                bookingId,
                _bookings[bookingId].bookingHash,
                debtor,
                iouAssigned[bookingId][debtor]
            )
        );
    }

    // ================================================================== internals

    function _requireOpen(Booking storage b) private view {
        if (b.status != Status.Open) revert NotOpen();
        if (block.timestamp >= b.deadline) revert DeadlinePassed();
    }

    function _checkHoldWindow(uint32 holdWindow) private pure {
        if (holdWindow < MIN_HOLD_WINDOW || holdWindow > MAX_HOLD_WINDOW) revert BadHoldWindow();
    }

    /// @dev Moves `value` from `a.from` into this contract. The token checks the signature, the window and
    ///      that the nonce is unused, and only lets this contract (the `to`) submit it.
    function _pull(Auth calldata a, uint256 value, bytes32 nonce) private {
        IERC3009(address(token)).receiveWithAuthorization(
            a.from, address(this), value, a.validAfter, a.validBefore, nonce, a.v, a.r, a.s
        );
    }

    function _cancelSeat(uint256 bookingId, address payer) private {
        Booking storage b = _bookings[bookingId];
        if (b.status != Status.Open) revert NotOpen();
        if (payer == b.organiser) revert OrganiserMustCancelBooking();
        uint8 held = seatsHeld[bookingId][payer];
        if (held == 0) revert NothingToCancel();

        seatsHeld[bookingId][payer] = 0;
        b.paidSeats -= held;
        payAttempt[bookingId][payer]++;
        _removePayer(bookingId, payer);
        emit SeatCancelled(bookingId, payer, b.paidSeats);

        uint256 amount = uint256(held) * b.seatPrice;
        emit Refunded(bookingId, payer, amount);
        token.safeTransfer(payer, amount);
    }

    function _cancelBooking(uint256 bookingId, address caller) private {
        Booking storage b = _bookings[bookingId];
        if (b.status != Status.Open) revert NotOpen();
        if (caller != b.organiser) revert NotOrganiser();
        b.status = Status.Cancelled;
        emit BookingCancelled(bookingId);
        _refundAll(bookingId, b);
    }

    function _assignIou(uint256 bookingId, address caller, address debtor, uint8 seatsCount) private {
        Booking storage b = _bookings[bookingId];
        if (caller != b.organiser) revert NotOrganiser();
        if (b.backstopSeats == 0) revert NotBackstopped();
        if (debtor == address(0) || debtor == b.organiser) revert BadDebtor();
        if (seatsCount == 0 || uint256(b.iouSeats) + seatsCount > b.backstopSeats) revert TooManyIouSeats();

        b.iouSeats += seatsCount;
        uint256 amount = uint256(seatsCount) * b.seatPrice;
        iou[bookingId][debtor] += amount;
        iouAssigned[bookingId][debtor] += amount;
        emit IouRecorded(bookingId, debtor, seatsCount, amount);
    }

    function _confirm(uint256 bookingId, Booking storage b) private {
        b.status = Status.Confirmed;
        address payout = b.payout;
        uint256 amount = uint256(b.seats) * b.seatPrice;
        emit BookingConfirmed(bookingId, payout, amount);
        token.safeTransfer(payout, amount);
    }

    /// @dev Pushes every share back. A transfer that fails (e.g. a blacklisted payer on a USDC-style token)
    ///      becomes a refundCredit instead of blocking everyone else's refund.
    function _refundAll(uint256 bookingId, Booking storage b) private {
        address[] storage payers = _payers[bookingId];
        uint256 n = payers.length;
        for (uint256 i; i < n; ++i) {
            address payer = payers[i];
            uint8 held = seatsHeld[bookingId][payer];
            if (held == 0) continue;
            seatsHeld[bookingId][payer] = 0;
            uint256 amount = uint256(held) * b.seatPrice;
            if (_tryTransfer(payer, amount)) {
                emit Refunded(bookingId, payer, amount);
            } else {
                refundCredit[payer] += amount;
                emit RefundCredited(bookingId, payer, amount);
            }
        }
    }

    /// @dev Like SafeERC20.safeTransfer, but returns false instead of reverting.
    function _tryTransfer(address to, uint256 amount) private returns (bool) {
        (bool ok, bytes memory ret) = address(token).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!ok) return false;
        if (ret.length == 0) return address(token).code.length > 0;
        return ret.length == 32 && abi.decode(ret, (uint256)) == 1;
    }

    function _removePayer(uint256 bookingId, address payer) private {
        address[] storage payers = _payers[bookingId];
        uint256 n = payers.length;
        for (uint256 i; i < n; ++i) {
            if (payers[i] == payer) {
                payers[i] = payers[n - 1];
                payers.pop();
                return;
            }
        }
    }
}
