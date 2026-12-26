"""Optional macOS-only route for the dedicated domestic sampling browser.

Uses the selected interface's DNS and IP_BOUND_IF for this process only. TLS
stays in Chromium. No system settings, certificates or existing profiles change.
"""
import asyncio
import base64
import contextlib
import ipaddress
import json
import os
import re
import secrets
import socket
import struct
import subprocess
import sys
import time

BOUND_IF = 25  # IP_BOUND_IF on macOS
cache = {}


def scoped_dns(interface):
    if sys.platform != 'darwin' or not re.fullmatch(r'en[0-9]+', interface):
        raise ValueError('仅支持本机 macOS 的 en 网卡')
    settings = subprocess.check_output(['/usr/sbin/scutil', '--dns'], text=True)
    for block in settings.split('resolver #'):
        if f'({interface})' in block:
            addresses = re.findall(r'nameserver\[\d+\]\s*:\s*([\d.]+)\s', block)
            if addresses:
                return socket.if_nametoindex(interface), list(dict.fromkeys(addresses))
    raise ValueError('所选网卡没有可用的 IPv4 DNS')


def query(name, resolver, index):
    # Bounded IPv4 lookup. DNS names are skipped, never dereferenced or used as destinations.
    nonce = secrets.token_bytes(2)
    labels = b''.join(bytes([len(s)]) + s.encode('ascii') for s in name.split('.'))
    question = nonce + struct.pack('!5H', 256, 1, 0, 0, 0) + labels + b'\0\0\x01\0\x01'
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.IPPROTO_IP, BOUND_IF, index)
        sock.settimeout(3)
        sock.connect((resolver, 53))
        sock.send(question)
        reply = sock.recv(4096)
    if reply[:2] != nonce or reply[12:len(question)] != question[12:] or reply[3] & 15:
        return []
    offset, records = len(question), []
    for _ in range(int.from_bytes(reply[6:8], 'big')):
        while reply[offset] and reply[offset] < 64:
            offset += reply[offset] + 1
        offset += 2 if reply[offset] else 1
        kind, scope, _, size = struct.unpack_from('!HHIH', reply, offset)
        offset += 10
        if kind == scope == 1 and size == 4:
            ip = ipaddress.IPv4Address(reply[offset:offset+4])
            if ip.is_global and not ip.is_multicast:
                records.append(str(ip))
        offset += size
    return records


def dial(host, index, servers):
    cached = cache.get(host)
    ips = cached[1] if cached and time.monotonic() < cached[0] else []
    if not ips:
        for resolver in servers:
            with contextlib.suppress(OSError, ValueError, IndexError, struct.error):
                ips = query(host, resolver, index)
            if ips:
                cache[host] = (time.monotonic() + 45, ips)
                break
    for ip in ips[:2]:
        conn = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            conn.setsockopt(socket.IPPROTO_IP, BOUND_IF, index)
            conn.settimeout(6)
            conn.connect((ip, 443))
            conn.setblocking(False)
            return conn
        except OSError:
            conn.close()
    raise OSError('connection unavailable')


async def pipe(reader, writer):
    while True:
        data = await reader.read(65536)
        if not data:
            break
        writer.write(data)
        await writer.drain()


async def main():
    index, servers = scoped_dns(sys.argv[1])
    first = json.loads(sys.stdin.readline())
    domains = tuple(first['domains'])
    token = b'basic ' + base64.b64encode(('local:' + first['key']).encode())

    async def serve(reader, writer):
        upstream = None
        try:
            headers = (await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), 10)).split(b'\r\n')
            match = re.fullmatch(rb'CONNECT ([a-z0-9.-]{1,253}):443 HTTP/1\.[01]', headers[0])
            auth = next((h.partition(b':')[2].strip() for h in headers if h.lower().startswith(b'proxy-authorization:')), b'')
            if not secrets.compare_digest(auth[:6].lower() + auth[6:], token):
                writer.write(b'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="FlyGEO"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
                await writer.drain()
                return
            host = match[1].decode() if match else ''
            if not any(host == d or host.endswith('.' + d) for d in domains):
                writer.write(b'HTTP/1.1 403 Forbidden\r\n\r\n')
                await writer.drain()
                return
            conn = await asyncio.get_running_loop().run_in_executor(None, dial, host, index, servers)
            other, upstream = await asyncio.open_connection(sock=conn)
            writer.write(b'HTTP/1.1 200 Connection Established\r\n\r\n')
            await writer.drain()
            pipes = [asyncio.create_task(pipe(reader, upstream)), asyncio.create_task(pipe(other, writer))]
            _, pending = await asyncio.wait(pipes, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
            await asyncio.gather(*pipes, return_exceptions=True)
        except (OSError, ValueError, asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError):
            pass
        finally:
            writer.close()
            if upstream:
                upstream.close()

    server = await asyncio.start_server(serve, '127.0.0.1', 0, limit=16384)
    async with server:
        print(server.sockets[0].getsockname()[1], flush=True)
        # Shut down on parent exit, including a failed Chromium launch.
        await asyncio.get_running_loop().run_in_executor(None, sys.stdin.read)


if __name__ == '__main__':
    try:
        asyncio.run(main())
    except (OSError, ValueError) as e:
        sys.exit(str(e))
