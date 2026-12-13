from __future__ import annotations


def divide_revenue(total_revenue: float, active_users: int) -> float:
    return total_revenue / active_users


def compute_margin(revenue: float, users: int) -> float:
    arpu = divide_revenue(revenue, users)
    return round(arpu * 0.25, 2)


def run_pipeline() -> float:
    revenue = 12500.0
    users = 0  # Deliberate zero to demonstrate Bug Journey trace
    return compute_margin(revenue, users)


if __name__ == "__main__":
    print(run_pipeline())
