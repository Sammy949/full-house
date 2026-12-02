#!/usr/bin/env bash
# Negative controls: break FullHouse.sol on purpose, one rule at a time, and check that the test written
# for that rule fails. A test suite that stays green when its rule is removed is not testing that rule.
#
#   cd contracts && bash test/negative-controls.sh
#
# Every mutation is applied to src/FullHouse.sol and undone right after (and on exit, even on Ctrl-C).
# Exits non-zero if any mutation survives.
set -uo pipefail
cd "$(dirname "$0")/.."

SRC=src/FullHouse.sol
BACKUP=$(mktemp)
cp "$SRC" "$BACKUP"
trap 'cp "$BACKUP" "$SRC"; rm -f "$BACKUP"' EXIT

caught=0
missed=0

# control <description> <test path glob> <test name expected to fail> <exact text> <replacement>
control() {
  local desc=$1 path=$2 want=$3 from=$4 to=$5
  cp "$BACKUP" "$SRC"
  if ! python3 - "$SRC" "$from" "$to" <<'EOF'
import sys
p, a, b = sys.argv[1:]
s = open(p).read()
if s.count(a) != 1:
    sys.exit(f"mutation text found {s.count(a)} times, expected once: {a!r}")
open(p, "w").write(s.replace(a, b))
EOF
  then
    echo "ERROR   $desc (could not apply mutation)"; missed=$((missed + 1)); return
  fi
  local out
  out=$(forge test --offline --match-path "$path" 2>&1)
  if grep -qE "^\[FAIL.*\] $want|^\[FAIL[^]]*\] $want|FAIL.*$want" <<<"$out"; then
    echo "caught  $desc  ->  $want"; caught=$((caught + 1))
  elif grep -q "Compiler run failed" <<<"$out"; then
    echo "ERROR   $desc (mutation does not compile)"; missed=$((missed + 1))
  else
    echo "MISSED  $desc  (expected $want to fail)"; missed=$((missed + 1))
  fi
}

INV='test/invariant/FullHouseInvariant.t.sol'
UNIT='test/FullHouse.t.sol'

echo "== invariants"
control "failed refund push is dropped instead of credited" "$INV" invariant_1_escrowFullyAccounted \
  "                refundCredit[payer] += amount;" ""
control "booking confirms one seat early" "$INV" invariant_2_venuePaidExactlyOnceWhenFull \
  "if (paid == b.seats) _confirm(bookingId, b);" "if (paid + 1 == b.seats) _confirm(bookingId, b);"
control "expire skips the Open check (a confirmed booking can expire)" "$INV" invariant_3_finalStatesAreFinal \
  "    function expire(uint256 bookingId) external nonReentrant {
        Booking storage b = _bookings[bookingId];
        if (b.status != Status.Open) revert NotOpen();" \
  "    function expire(uint256 bookingId) external nonReentrant {
        Booking storage b = _bookings[bookingId];"
control "seats can be paid after the deadline" "$INV" invariant_4_noPaymentAfterDeadline \
  "        if (block.timestamp >= b.deadline) revert DeadlinePassed();" ""
control "refunds go to the organiser instead of each payer" "$INV" invariant_5_noShareLeaks \
  "if (_tryTransfer(payer, amount)) {" "if (_tryTransfer(b.organiser, amount)) {"

echo "== signature binding (unit tests)"
control "create nonce ignores the venue's terms" "$UNIT" test_create_signatureCannotBeReusedWithOtherTerms \
  "organiser, venueTerms, seatPrice" "organiser, bytes32(0), seatPrice"
control "signed action nonce never consumed" "$UNIT" test_action_replayOfUsedActionFails \
  "        _useCheckedNonce(act.signer, act.nonce);" ""
control "action nonce left out of the signed digest" "$UNIT" test_action_replayWithBumpedNonceFails \
  "                    act.nonce,
                    act.deadline" "                    uint256(0),
                    act.deadline"
control "action signature not checked" "$UNIT" test_action_wrongSignerFails \
  "if (!SignatureChecker.isValidSignatureNow(act.signer, actionDigest(act), signature)) {" "if (false) {"
control "action deadline not checked" "$UNIT" test_action_expiredDeadlineFails \
  "        if (block.timestamp > act.deadline) revert ActionExpired();" ""
control "action booking hash not checked" "$UNIT" test_action_bookingHashMustMatch \
  "        if (act.bookingHash != _bookings[act.bookingId].bookingHash) revert BookingMismatch();" ""

echo "== review regressions (F1-F3, payout snapshot)"
REG='test/ReviewRegressions.t.sol'
control "F1: seat nonce ignores the booking hash" "$REG" test_review_F1_seatSignatureForFutureIdCannotFillAnotherBooking \
  "                bookingId,
                _bookings[bookingId].bookingHash,
                payer," "                bookingId,
                bytes32(0),
                payer,"
control "F1: booking hash ignores the create nonce" "$REG" test_review_F1_seatSignatureBoundToTermsNotJustId \
  "b.deadline, b.allowBackstop, createNonce_" "b.deadline, b.allowBackstop, bytes32(0)"
control "F2: payAttempt back to uint8" "$REG" test_review_F2_manyCancelsStillWork \
  "mapping(address payer => uint32)) public payAttempt" "mapping(address payer => uint8)) public payAttempt"
control "F3: venue terms not bound at signing" "$REG" test_review_F3_venueCannotChangeTermsAfterOrganiserSigns \
  "abi.encode(venueId, v.payout, v.holdWindow, v.allowBackstop)" "abi.encode(venueId, v.payout)"
control "F3: payout not bound at signing" "$REG" test_review_F3_payoutChangeAfterSigningAlsoInvalidates \
  "abi.encode(venueId, v.payout, v.holdWindow, v.allowBackstop)" "abi.encode(venueId, v.holdWindow, v.allowBackstop)"
control "payout read from the venue at confirm time" "$REG" test_review_payoutFixedAtCreation \
  "        address payout = b.payout;" "        address payout = _venues[b.venueId].payout;"

echo
echo "$caught caught, $missed missed"
[ "$missed" -eq 0 ]
