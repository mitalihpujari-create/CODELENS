from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class BaseEntity:
    entity_id: str = ""

    def label(self) -> str:
        return f"Entity({self.entity_id})"


@dataclass
class OrderItem:
    sku: str
    name: str
    unit_price: float
    quantity: int

    def line_total(self) -> float:
        return round(self.unit_price * self.quantity, 2)


@dataclass
class Order(BaseEntity):
    order_id: str = ""
    customer_tier: str = "standard"
    items: list[OrderItem] = field(default_factory=list)

    def __post_init__(self) -> None:
        if not self.entity_id:
            self.entity_id = self.order_id
