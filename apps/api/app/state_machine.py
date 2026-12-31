from __future__ import annotations

from typing import Final

REQUESTED: Final = "REQUESTED"
SLOT_APPROVED: Final = "SLOT_APPROVED"
ORDER_SUBMITTED: Final = "ORDER_SUBMITTED"
REVIEW_SUBMITTED: Final = "REVIEW_SUBMITTED"
RETURN_WINDOW_PENDING: Final = "RETURN_WINDOW_PENDING"
FINAL_PROOF_SUBMITTED: Final = "FINAL_PROOF_SUBMITTED"
SELLER_APPROVED: Final = "SELLER_APPROVED"
PAID: Final = "PAID"
APPEAL_OPEN: Final = "APPEAL_OPEN"
REJECTED: Final = "REJECTED"
CANCELLED: Final = "CANCELLED"

ALL_STATES: Final[frozenset[str]] = frozenset(
    {
        REQUESTED,
        SLOT_APPROVED,
        ORDER_SUBMITTED,
        REVIEW_SUBMITTED,
        RETURN_WINDOW_PENDING,
        FINAL_PROOF_SUBMITTED,
        SELLER_APPROVED,
        PAID,
        APPEAL_OPEN,
        REJECTED,
        CANCELLED,
    }
)

POST_ORDER_STATES: Final[frozenset[str]] = frozenset(
    {
        ORDER_SUBMITTED,
        REVIEW_SUBMITTED,
        RETURN_WINDOW_PENDING,
        FINAL_PROOF_SUBMITTED,
        SELLER_APPROVED,
    }
)

TERMINAL_STATES: Final[frozenset[str]] = frozenset({PAID, REJECTED, CANCELLED})

ALLOWED_TRANSITIONS: Final[dict[str, frozenset[str]]] = {
    REQUESTED: frozenset({SLOT_APPROVED, REJECTED, CANCELLED}),
    SLOT_APPROVED: frozenset({ORDER_SUBMITTED, CANCELLED, REJECTED}),
    ORDER_SUBMITTED: frozenset({REVIEW_SUBMITTED, APPEAL_OPEN, REJECTED, CANCELLED}),
    REVIEW_SUBMITTED: frozenset({RETURN_WINDOW_PENDING, APPEAL_OPEN, REJECTED, CANCELLED}),
    RETURN_WINDOW_PENDING: frozenset({FINAL_PROOF_SUBMITTED, APPEAL_OPEN, REJECTED, CANCELLED}),
    FINAL_PROOF_SUBMITTED: frozenset({SELLER_APPROVED, APPEAL_OPEN, REJECTED, CANCELLED}),
    SELLER_APPROVED: frozenset({PAID, APPEAL_OPEN, REJECTED, CANCELLED}),
    # Appeal resolution restores a post-order state, approves the seller, pays, or closes.
    APPEAL_OPEN: frozenset(
        {
            ORDER_SUBMITTED,
            REVIEW_SUBMITTED,
            RETURN_WINDOW_PENDING,
            FINAL_PROOF_SUBMITTED,
            SELLER_APPROVED,
            PAID,
            REJECTED,
            CANCELLED,
        }
    ),
    PAID: frozenset(),
    REJECTED: frozenset(),
    CANCELLED: frozenset(),
}

# Statuses from which a payout row (sheet sync or manual payout) may move to PAID.
PAYABLE_STATES: Final[frozenset[str]] = frozenset({SELLER_APPROVED, APPEAL_OPEN})


class InvalidTransition(ValueError):
    def __init__(self, current: str, target: str):
        self.current = current
        self.target = target
        super().__init__(f"Invalid order transition: {current} -> {target}")


def can_transition(current: str, target: str) -> bool:
    if current not in ALLOWED_TRANSITIONS or target not in ALL_STATES:
        return False
    return target in ALLOWED_TRANSITIONS[current]


def assert_transition(current: str, target: str) -> None:
    if not can_transition(current, target):
        raise InvalidTransition(current, target)


def is_terminal(status: str) -> bool:
    return status in TERMINAL_STATES


def assert_payable(current: str) -> None:
    """Payout reconciliation may only complete an approved/appealed order."""
    assert_transition(current, PAID)
    if current not in PAYABLE_STATES:
        raise InvalidTransition(current, PAID)


def next_status_for_proof_commit(current: str, stage: str) -> str | None:
    """Return the new order status after a buyer commits a proof, or None if unchanged.

    Raises InvalidTransition if the stage is not valid in the current state.
    """
    if stage == "order":
        # The order screenshot is uploaded while submitting the order (SLOT_APPROVED)
        # and may be re-uploaded after submission. Uploading it does not change status.
        if current in {SLOT_APPROVED, ORDER_SUBMITTED, REVIEW_SUBMITTED, RETURN_WINDOW_PENDING, FINAL_PROOF_SUBMITTED, SELLER_APPROVED}:
            return None
        raise InvalidTransition(current, f"PROOF:{stage}")
    if stage == "review":
        if current == ORDER_SUBMITTED:
            return REVIEW_SUBMITTED
        if current == REVIEW_SUBMITTED:
            return None  # re-upload after rejection
        raise InvalidTransition(current, f"PROOF:{stage}")
    if stage == "final_no_return":
        if current == RETURN_WINDOW_PENDING:
            return FINAL_PROOF_SUBMITTED
        if current == FINAL_PROOF_SUBMITTED:
            return None  # re-upload after rejection
        raise InvalidTransition(current, f"PROOF:{stage}")
    if stage == "seller_feedback":
        if current in POST_ORDER_STATES:
            return None  # optional/extra proof; does not move the order status
        raise InvalidTransition(current, f"PROOF:{stage}")
    if stage == "appeal":
        if current == APPEAL_OPEN:
            return None
        raise InvalidTransition(current, f"PROOF:{stage}")
    raise InvalidTransition(current, f"PROOF:{stage}")


def next_status_for_proof_approval(current: str, stage: str) -> str | None:
    if stage == "review" and current == REVIEW_SUBMITTED:
        return RETURN_WINDOW_PENDING
    if stage == "final_no_return" and current == FINAL_PROOF_SUBMITTED:
        return SELLER_APPROVED
    return None
