"""Redis inside this one process, for the servers that run on a PC (desktop/serve.py
and deploy/public_serve.py): no Redis server to install or keep running.

    import inproc_redis
    inproc_redis.install()          # before `import app`
    import app as A
    inproc_redis.install_scripts(A)

The app keeps its stream buffers, cancellations and rate limits in Redis. With
one process serving every request, an in-process fake (fakeredis) holds the
same data. A second process would not see it: run one process, many threads.
"""
import threading

import fakeredis
import redis

# One shared fake server, so every client in this process (the turn worker,
# the stream reader, the claims) sees the same data.
_REDIS = fakeredis.FakeServer()


def _fake_from_url(url, **kw):
    return fakeredis.FakeStrictRedis(server=_REDIS, decode_responses=kw.get("decode_responses", False))


def install() -> None:
    """Every redis.from_url in this process returns the shared fake. Call before importing app."""
    redis.from_url = _fake_from_url
    redis.Redis.from_url = staticmethod(_fake_from_url)


# fakeredis runs Lua only with the lupa package, which this app does not need:
# app.py's few scripts are small, and in this one process a lock makes their
# Python versions just as atomic. Without them a finished turn kept its claim
# on the chat, and the page replayed the turn's stream again and again.
_SCRIPT_LOCK = threading.Lock()


def _claim_beat(r, keys, args):
    value = r.get(keys[0])
    if value is None or _s(value) == str(args[0]):
        r.set(keys[0], args[0], ex=int(args[1]))
        return 1
    return 0


def _claim_release(r, keys, args):
    return r.delete(keys[0]) if _s(r.get(keys[0])) == str(args[0]) else 0


def _release_if_quiet(r, keys, args):
    if _s(r.get(keys[0])) != str(args[0]):
        return -1
    if r.llen(keys[1]) > 0:
        return 0
    r.delete(keys[0])
    return 1


def _push_if_claimed(r, keys, args):
    if not r.get(keys[0]):
        return 0
    r.rpush(keys[1], args[0])
    r.expire(keys[1], int(args[1]))
    return 1


def _slot_take(r, keys, args):
    r.zremrangebyscore(keys[0], "-inf", args[0])
    if r.zscore(keys[0], args[3]) is None and r.zcard(keys[0]) >= int(args[1]):
        return 0
    r.zadd(keys[0], {args[3]: float(args[2])})
    r.expire(keys[0], int(args[4]))
    return 1


def _s(value):
    return value.decode() if isinstance(value, bytes) else value


def install_scripts(A) -> None:
    """Run app.py's Redis scripts as their Python versions (no Lua in fakeredis)."""
    scripts = {
        A._LUA_CLAIM_BEAT: _claim_beat,
        A._LUA_CLAIM_RELEASE: _claim_release,
        A._LUA_RELEASE_IF_QUIET: _release_if_quiet,
        A._LUA_PUSH_IF_CLAIMED: _push_if_claimed,
        A._LUA_SLOT_TAKE: _slot_take,
    }

    def _script(redis_url, source):
        fn = scripts.get(source)
        if fn is None:
            raise RuntimeError("inproc_redis has no Python version of this Redis script")
        client = A._redis_client(redis_url)

        def run(keys=(), args=(), client_override=None):
            with _SCRIPT_LOCK:
                return fn(client_override or client, list(keys), list(args))
        return run

    A._script = _script
