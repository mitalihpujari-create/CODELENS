from __future__ import annotations

from models.order import Order
from validators.order_validator import validate_discount


def compute_tax(amount: float, tax_rate: float) -> float:
    if amount <= 0 or tax_rate <= 0:
        return 0.0
    return round(amount * tax_rate, 2)


def apply_tiered_discount(subtotal: float, customer_tier: str) -> float:
    discount_rate = validate_discount(customer_tier)
    if subtotal >= 500:
        discount_rate += 0.05
    return round(subtotal * (1.0 - discount_rate), 2)


def calculate_order_total(order: Order, tax_rate: float = 0.08) -> dict[str, float]:
    subtotal = round(sum(item.line_total() for item in order.items), 2)
    discounted = apply_tiered_discount(subtotal, order.customer_tier)
    tax = compute_tax(discounted, tax_rate)
    final_total = round(discounted + tax, 2)
    return {
        "subtotal": subtotal,
        "discounted_subtotal": discounted,
        "tax": tax,
        "final_total": final_total,
    }
