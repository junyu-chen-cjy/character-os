# Character Relay v1

The service runs on Node.js 24 and uses the built-in SQLite driver and the pinned `ws` dependency. It routes encrypted frames, tracks online sockets and authenticates routing credentials. Install only the `relay` package. Keep the bundle directory structure because the Relay imports the shared protocol constants from `src/network/character/protocol.js`.

Production checks the exact dependency version in the Relay lockfile. The pinned version includes the upstream fix for the WebSocket resource exhaustion advisory. [ws security advisory](https://github.com/websockets/ws/security/advisories/GHSA-37g9-w4hg-h9qr)

## Local test

```sh
cd relay
npm ci --omit=dev
CHARACTER_RELAY_LOCAL_TEST=1 CHARACTER_RELAY_PORT=8787 \
  CHARACTER_RELAY_DATA_DIR=/tmp/character-relay-test npm start
curl -f http://127.0.0.1:8787/healthz
```

Use `http://127.0.0.1:8787` in Character OS Settings and in the test client. Local-test mode can listen only on IPv4 loopback.

## VPS installation checklist

These steps apply when the host operator authorizes deployment.

For the Singapore VPS, see the [production install and operations runbook](deploy/README.md). It includes the dedicated TLS service, release layout, and Linux backup and rollback commands.

1. Check the existing proxy, ports, free RAM and disk on the VPS. Use a dedicated unprivileged service account `character-relay` and install the bundle under `/opt/character-relay` with an administrator as owner of the executable files. Verify `/usr/bin/node --version` is at least 24 or adjust `ExecStart` to the absolute path of the Node 24 binary. Run `npm ci --omit=dev` in `/opt/character-relay/relay`.
2. Copy `character-relay.env.example` to `/etc/character-relay/relay.env` and restrict it to the administrator. Choose a free loopback port. Configure the intended HTTPS Relay URL in Character OS with remote access off to obtain the device ID. Enter that exact ID in `CHARACTER_RELAY_DEVICE_IDS`. An origin change creates an independent installation ID.
3. Add an independent host such as `relay.junyuchen.ai` to the existing TLS proxy. For a direct DNS record, point the authorized Cloudflare record to the VPS and issue a certificate for that hostname. If Cloudflare proxies the record, use Full (strict) and proxy WebSocket support. Pass HTTP/1.1 WebSocket upgrade headers to the loopback upstream, disable proxy response buffering for that host, and allow at least 75 seconds of WebSocket idle time. The built-in service sends heartbeats every 15 seconds. Example Caddy host block:

   ```caddyfile
   relay.junyuchen.ai {
       reverse_proxy 127.0.0.1:8787
   }
   ```

   Keep the upstream port inaccessible from the network. Existing HTTPS and certificate-challenge firewall rules apply at the proxy. Connect clients to the HTTPS hostname, with normal certificate verification. Standalone TLS is also supported with both certificate and key paths in the environment file. In that mode expose only the selected TLS port and explicitly select its listen address. [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) · [Cloudflare Full (strict)](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/)
4. Install `character-relay.service` into `/etc/systemd/system`, then use `systemctl daemon-reload` and `systemctl enable --now character-relay`. Verify the local and HTTPS `/healthz` routes. Enable remote access on the Mac and pair a client from Settings.

## Operations

```sh
systemctl status character-relay
journalctl -u character-relay -n 50 --no-pager
systemctl stop character-relay
systemctl start character-relay
curl -f https://relay.junyuchen.ai/healthz
```

For an update, take a database backup, install the new bundle and its lockfile in a staging directory, stop the service, swap the application files, start it and check health. Preserve the environment file and state directory. Keep the prior bundle for rollback until access and reconnection pass. Do not log Authorization headers, token-exchange bodies, WebSocket payloads or pairing codes at the proxy.

SQLite lives at `/var/lib/character-relay/relay.sqlite` under a private systemd StateDirectory. The DB contains device/client IDs, hashed Relay refresh credentials and expiries. While running, use SQLite's online backup, for example `sqlite3 /var/lib/character-relay/relay.sqlite ".backup '/secure-backups/character-relay.sqlite'"`. Keep the backup owner-only. To restore, stop the service, remove stale WAL/SHM files from that stopped database, install the backup with the service account as owner and mode 0600, then restart. The Mac resynchronizes its authoritative client list on reconnect. Relay access tickets and socket state are recreated in memory.

The relay is single-process with bounded socket counts and message sizes. A 1 GB host can start with the supplied service limits. Check `systemctl show character-relay -p MemoryCurrent -p TasksCurrent` under your actual traffic. The proxy and already running services consume separate memory.
