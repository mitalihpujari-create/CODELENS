from __future__ import annotations

from models.order import Order
from services.pricing_calculator import calculate_order_total
from utils.formatting import slugify
from validators.order_validator import validate_order


class OrderService:
    def __init__(self, tax_rate: float = 0.08) -> None:
        self.tax_rate = tax_rate

    def process_order(self, order: Order) -> dict:
        errors = validate_order(order)
        if errors:
            raise ValueError("; ".join(errors))
        totals = calculate_order_total(order, tax_rate=self.tax_rate)
        return {
            "order_id": order.order_id,
            "reference_slug": slugify(order.order_id),
            **totals,
        }
