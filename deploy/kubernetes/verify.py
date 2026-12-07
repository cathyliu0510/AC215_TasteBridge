"""Verify the public GKE origin from a client outside the cluster."""

import argparse
import http.client
import json
import re
import secrets
import socket
import sys
import time
from urllib.parse import urlsplit

from render import public_host


def require(value, message):
    if not value:
        raise ValueError(message)


class PublicDesk:
    def __init__(self, host):
        self.host = host

    def request(self, path, *, method="GET", body=None, token=None, https=True):
        # HTTP(S)Connection never follows a redirect with a role token or reads proxy env.
        connection = (http.client.HTTPSConnection if https else http.client.HTTPConnection)(self.host, timeout=20)
        headers = {"Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if token:
            headers["Authorization"] = "Bearer " + token
        try:
            connection.request(method, path, body=json.dumps(body).encode() if body is not None else None,
                               headers=headers)
            response = connection.getresponse()
            return response.status, response.headers, response.read()
        finally:
            connection.close()

    def api(self, path, body=None, token=None):
        status, _, data = self.request("/api" + path, method="POST" if body is not None else "GET",
                                       body=body, token=token)
        require(status == 200, f"/api{path.split('?')[0]} returned HTTP {status}")
        return json.loads(data)

    def check_routing(self, address):
        actual = {result[4][0] for result in socket.getaddrinfo(self.host, 443, type=socket.SOCK_STREAM)}
        require(actual == {address}, f"Public DNS for {self.host} must resolve to the Ingress IPv4 address {address}")
        status, headers, _ = self.request("/join", method="HEAD", https=False)
        target = urlsplit(headers.get("Location", ""))
        require(status in {301, 302, 307, 308} and target.scheme == "https" and target.hostname == self.host
                and target.port in (None, 443) and target.path == "/join",
                "HTTP /join must redirect to the same invite entry over HTTPS")
        for path in ("/join", "/mine", "/s"):
            status, headers, _ = self.request(path, method="HEAD")
            require(status == 200 and headers.get("Referrer-Policy") == "no-referrer"
                    and headers.get_content_type() == "text/html", f"HTTPS {path} must serve the private reading desk")
        require(self.api("/ready") == {"status": "ok", "sessions": "postgresql"},
                "The public frontend did not reach a PostgreSQL-ready backend")


def verify_pair(api, ids, fingerprint):
    owner = secrets.token_urlsafe(32)
    started = api("/sessions", {"owner": owner, "invite_version": 2})
    invite = started.get("invitation") or ""
    require(started.get("role") == 0 and re.fullmatch(r"[A-Za-z0-9_-]{22}", invite),
            "Could not create a short friend invitation")
    current = "/sessions/current"
    friend = api(current, {"kind": "join"}, invite)
    require(friend["role"] == 1 and friend["invitation"] is None, "The invitation did not open Reader B")
    for token, picks in ((owner, ids[:5]), (invite, ids[5:])):
        state = api(current, {"kind": "picks", "picks": picks}, token)
        api(current, {"kind": "ready", "revision": state["revision"]}, token)
    shortlist = api(current, token=owner)["result"]
    require(shortlist and shortlist == api(current, token=invite)["result"]
            and shortlist["artifact_fingerprint"] == fingerprint, "Readers did not receive the same model result")
    offered = [item["book"]["book_id"] for item in shortlist["recommendations"]]
    require(len(set(offered)) == 5 and set(offered).isdisjoint(ids), "The shared shortlist needs five new books")
    for token in (owner, invite):
        for book in offered:
            api(current, {"kind": "vote", "book_id": book, "vote": "yes" if book == offered[0] else "no"}, token)
    for token in (owner, invite):
        result = api(current, token=token)
        require(result["complete"] and result["choice"] == offered[0], "A reader could not resume the shared choice")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public-origin", required=True)
    parser.add_argument("--expected-ip", required=True)
    parser.add_argument("--fingerprint", required=True)
    parser.add_argument("--books", type=int, required=True)
    args = parser.parse_args()
    desk = PublicDesk(public_host(args.public_origin))
    # While a newly Active certificate propagates, retry only public, read-only checks.
    deadline = time.monotonic() + 180
    while True:
        try:
            desk.check_routing(args.expected_ip)
            break
        except (OSError, http.client.HTTPException, ValueError):
            if time.monotonic() >= deadline:
                raise
            time.sleep(5)
    health = desk.api("/health")
    require(health["artifact_fingerprint"] == args.fingerprint and health["num_books"] == args.books,
            "The public backend is serving a different model or catalogue")
    ids = [book["book_id"] for book in desk.api("/books/search?q=the&limit=10")]
    require(len(set(ids)) == len(ids) == 10, "Catalogue search must return ten distinct books")
    same_device = desk.api("/recommend", {"reader_a": ids[:5], "reader_b": ids[5:], "k": 5})
    offered = {item["book"]["book_id"] for item in same_device["recommendations"]}
    require(same_device["artifact_fingerprint"] == args.fingerprint and len(offered) == 5 and offered.isdisjoint(ids),
            "The same-device recommendation did not return five new books from the expected model")
    verify_pair(desk.api, ids, args.fingerprint)
    print(f"Verified https://{desk.host}/ with {args.books:,} books ({args.fingerprint[:12]}), "
          "a PostgreSQL-backed private pair, independent votes and one shared result.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError) as error:
        sys.exit(f"Verification failed: {error}")
