from __future__ import annotations

from models.order import Order


def validate_quantity(quantity: int) -> bool:
    return isinstance(quantity, int) and quantity > 0


def validate_discount(tier: str) -> float:
    tier_map = {
        "standard": 0.0,
        "pro": 0.10,
        "enterprise": 0.20,
    }
    return tier_map.get(tier.lower(), 0.0)


def validate_order(order: Order) -> list[str]:
    errors: list[str] = []
    if not order.order_id:
        errors.append("Order ID is required.")
    if not order.items:
        errors.append("Order must contain at least one item.")
    for item in order.items:
        if not validate_quantity(item.quantity):
            errors.append(f"Invalid quantity for {item.sku}: {item.quantity}")
        if item.unit_price < 0:
            errors.append(f"Negative price for {item.sku}")
    return errors
