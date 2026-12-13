from __future__ import annotations


def count_target_pairs_bruteforce(n: int) -> int:
    """Implementation A: Nested O(n^2) scan counting pairs (i, j) where i + j == n."""
    nums = list(range(int(n)))
    matches = 0
    for i in range(len(nums)):
        for j in range(i + 1, len(nums)):
            if nums[i] + nums[j] == n:
                matches += 1
    return matches


def count_target_pairs_hashset(n: int) -> int:
    """Implementation B: Linear O(n) hash-set lookup counting pairs (i, j) where i + j == n."""
    nums = list(range(int(n)))
    seen: set[int] = set()
    matches = 0
    for x in nums:
        if (n - x) in seen:
            matches += 1
        seen.add(x)
    return matches
