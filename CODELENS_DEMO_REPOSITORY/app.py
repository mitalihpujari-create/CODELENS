from __future__ import annotations

from models.order import Order, OrderItem
from services.order_service import OrderService
from utils.formatting import format_currency


def run_demo_checkout() -> dict:
    service = OrderService(tax_rate=0.08)
    items = [
        OrderItem(sku="CL-101", name="Telemetry Sensor", unit_price=45.0, quantity=2),
        OrderItem(sku="CL-204", name="Edge Gateway", unit_price=120.0, quantity=1),
    ]
    order = Order(order_id="ORD-2026-01", customer_tier="pro", items=items)
    summary = service.process_order(order)
    summary["formatted_total"] = format_currency(summary["final_total"])
    return summary


def main() -> None:
    result = run_demo_checkout()
    print(f"Processed order {result['order_id']}: {result['formatted_total']}")


if __name__ == "__main__":
    main()
