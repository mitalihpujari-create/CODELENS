from __future__ import annotations

from models.order import Order, OrderItem
from services.order_service import OrderService
from services.pricing_calculator import calculate_order_total
from validators.order_validator import validate_order


def test_valid_order_total() -> None:
    order = Order(
        order_id="ORD-TEST-1",
        customer_tier="pro",
        items=[OrderItem(sku="A1", name="Widget", unit_price=100.0, quantity=2)],
    )
    assert validate_order(order) == []
    totals = calculate_order_total(order, tax_rate=0.10)
    assert totals["discounted_subtotal"] == 180.0
    assert totals["final_total"] == 198.0


def test_order_service_process() -> None:
    svc = OrderService(tax_rate=0.05)
    order = Order(
        order_id="ORD-TEST-2",
        customer_tier="standard",
        items=[OrderItem(sku="B2", name="Cable", unit_price=20.0, quantity=3)],
    )
    res = svc.process_order(order)
    assert res["final_total"] == 63.0
