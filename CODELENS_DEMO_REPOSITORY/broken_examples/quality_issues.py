from __future__ import annotations


def append_tag(tag: str, bucket: list = []) -> list:
    if tag == None:
        return bucket
    try:
        bucket.append(tag.strip())
    except:
        return bucket
    return bucket
