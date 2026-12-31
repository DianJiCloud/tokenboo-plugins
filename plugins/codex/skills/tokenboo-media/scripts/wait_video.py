#!/usr/bin/env python3
"""Wait for an existing Tokenboo video task and emit its completed JSON."""

import argparse
import json
import math
import os
import sys
import time
from email.utils import parsedate_to_datetime
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


DEFAULT_ORIGIN = "https://api.tokenboo.com:8443"
DEFAULT_INTERVAL_SECONDS = 4
DEFAULT_WAIT_SECONDS = 600
REQUEST_TIMEOUT_SECONDS = 15
STATUS_PATHS = {
    "common": "/v1/videos/",
    "seedance": "/api/v3/contents/generations/tasks/",
    "wan": "/v1/video/generations/",
    "minimax-v2": "/v2/query/video_generation/",
}
STATUS_FIELDS = ("status", "task_status", "taskStatus", "state")
COMPLETE = {"success", "succeed", "succeeded", "complete", "completed", "ok", "finished", "done"}
FAILED = {"failure", "failed", "fail", "error", "cancelled", "canceled", "expired"}
PENDING = {
    "submitted", "queued", "pending", "waiting", "not_start", "not_started",
    "in_progress", "processing", "running", "generating",
}
TRANSIENT_HTTP_STATUSES = {429, 502, 503, 504}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def positive_seconds(value):
    seconds = float(value)
    if not math.isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError("must be a positive, finite number of seconds")
    return seconds


def gateway_origin():
    origin = os.environ.get("TOKENBOO_BASE_URL", DEFAULT_ORIGIN).strip().rstrip("/")
    url = urlsplit(origin)
    if not url.hostname or url.username is not None or url.path or url.query or url.fragment:
        raise ValueError("TOKENBOO_BASE_URL must be an origin such as https://api.tokenboo.com:8443")
    is_local = url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1", "::1"}
    if url.scheme != "https" and not is_local:
        raise ValueError("TOKENBOO_BASE_URL must use HTTPS or a local HTTP origin")
    return origin


def nested_object(parent, name):
    value = parent.get(name)
    return value if isinstance(value, dict) else {}


def read_task_status(document):
    if not isinstance(document, dict):
        raise RuntimeError("expected a JSON object from the task endpoint")
    task = nested_object(document, "task")
    data = nested_object(document, "data")
    for record in (task, document, data, nested_object(document, "output"), nested_object(data, "output")):
        for field in STATUS_FIELDS:
            if isinstance(record.get(field), str) and record[field].strip():
                return record[field].strip().lower(), record
    raise RuntimeError("task status missing from response")


def retry_after(headers):
    value = headers.get("Retry-After", "").strip()
    if value.isascii() and value.isdecimal():
        return int(value)
    if value:
        try:
            return max(0, parsedate_to_datetime(value).timestamp() - time.time())
        except (TypeError, ValueError, OverflowError):
            return 0
    return 0


def wait_for_task(request, interval, timeout):
    opener = build_opener(NoRedirect)
    deadline = time.monotonic() + timeout
    last_status = "no response"
    while (remaining := deadline - time.monotonic()) > 0:
        delay = interval
        try:
            with opener.open(request, timeout=min(remaining, REQUEST_TIMEOUT_SECONDS)) as response:
                document = json.load(response)
        except HTTPError as error:
            with error:
                if error.code not in TRANSIENT_HTTP_STATUSES:
                    raise RuntimeError(f"task query returned HTTP {error.code}") from error
                delay = max(interval, retry_after(error.headers))
                last_status = f"HTTP {error.code}"
        except (URLError, TimeoutError) as error:
            last_status = str(error)
        else:
            status, record = read_task_status(document)
            if status in COMPLETE:
                return document
            if status in FAILED:
                message = nested_object(record, "error").get("message") or record.get("fail_reason")
                raise RuntimeError(f"task {status}" + (f" ({message})" if message else ""))
            if status not in PENDING:
                raise RuntimeError(f"unrecognized task status {status!r}")
            last_status = status
        time.sleep(max(0, min(delay, deadline - time.monotonic())))
    raise RuntimeError(f"polling timed out ({last_status}). Resume with the same task ID")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task_id", help="ID from the original video submission")
    parser.add_argument("--protocol", choices=STATUS_PATHS, default="common")
    parser.add_argument("--timeout", type=positive_seconds, default=DEFAULT_WAIT_SECONDS)
    parser.add_argument("--interval", type=positive_seconds, default=DEFAULT_INTERVAL_SECONDS)
    args = parser.parse_args()

    key = os.environ.get("TOKENBOO_API_KEY", "").strip()
    if not key:
        parser.error("TOKENBOO_API_KEY is required")
    task_id = args.task_id.strip()
    if not task_id or task_id in {".", ".."}:
        parser.error("task ID must be a nonempty path segment")

    try:
        path = STATUS_PATHS[args.protocol] + quote(task_id, safe="")
        request = Request(gateway_origin() + path, headers={
            "Authorization": f"Bearer {key}",
            "Accept": "application/json",
        })
        document = wait_for_task(request, args.interval, args.timeout)
    except (OSError, RuntimeError, ValueError) as error:
        print(f"Task {task_id}: {error}", file=sys.stderr)
        return 1
    print(json.dumps(document))
    return 0


if __name__ == "__main__":
    sys.exit(main())
