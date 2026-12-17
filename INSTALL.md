# Fresh NAS Setup

Steps to go from a brand-new UGREEN NAS to running services from this repo, with no manual git or Docker install needed on the host.

## 1. Enable SSH

Control Panel → Terminal & SNMP → enable SSH service.

## 2. Install Docker

App Center → install **Container Manager** (bundles Docker Engine + Docker Compose — no manual install needed).

## 3. SSH in and prepare a folder for repos

```sh
ssh <user>@<nas-ip>
sudo mkdir -p /volume1/apps/local /volume1/app-data
sudo chown "$USER":"$(id -gn)" /volume1/apps
```

`apps` is for things that can be rebuilt and `app-data` is for things that can't: see [Where files go](README.md#where-files-go).

`$USER:$USER` doesn't work here — UGOS doesn't create a same-named group per user like standard Linux. `id -gn` looks up your actual primary group instead.

## 4. Allow your user to run Docker without sudo

```sh
sudo usermod -aG docker "$USER"
```

Log out and SSH back in for the new group membership to take effect (`newgrp docker` only affects the current shell, not future sessions). Verify with:

```sh
docker ps
```

If this still fails with a permission error after re-login, UGOS's Container Manager may not use the standard `docker` group for permissions — fall back to prefixing docker commands with `sudo`.

## 5. Clone this repo — no git install required

```sh
docker run --rm -u "$(id -u):$(id -g)" \
  -v /volume1/apps:/data -w /data \
  alpine/git clone https://github.com/bjbr-dev/home-network.git
```

This repo is public, so no authentication is needed.

## 6. Deploy services

Before starting Caddy, create `docker/caddy/cloudflare.env` with a Cloudflare API token scoped to the `bjbr.me` zone (see [Setting Up Caddy](README.md#setting-up-caddy) in the README), and `docker/tinyauth/tinyauth.env` with the shared page login (see [Setting Up Tinyauth](README.md#setting-up-tinyauth)). Then deploy Caddy first, since it owns the shared Docker network the other services join (`--build` is required the first time, to build Caddy's custom image with the Cloudflare DNS plugin):

```sh
cd /volume1/apps/home-network
cd docker/caddy && docker compose up -d --build
cd ../tinyauth && docker compose up -d
cd ../actualbudget && docker compose up -d
```

## 7. Point DNS at the NAS

Add/update the `*.home.bjbr.me` DNS rewrite in AdGuard Home to the NAS's static IP — see the [Setting Up AdGuard Home](README.md#setting-up-adguard-home) section in the README.

## 8. Log in with an SSH key from Bitwarden

Replaces pasting the NAS password. The private key stays in Bitwarden, whose desktop app acts as the SSH agent and asks for approval at each login. These steps are for a Windows PC, in PowerShell.

1. In the Bitwarden **desktop app** (the browser extension can't do this), create the key: **New → SSH key**.
2. Turn on **Settings → Enable SSH agent**, with **Ask for authorization when using SSH agent** set to **Always**.
3. Disable the **OpenSSH Authentication Agent** service in `services.msc`, and leave the SSH agent off in any other password manager. Only one agent can run at a time.
4. Add the NAS to `~/.ssh/config`. `nas` is only a nickname, so it doesn't need to exist in DNS:

   ```
   Host nas
     HostName <nas-ip>
     User <user>
   ```

5. Check that only the new key is listed, then copy it to the NAS. This asks for the password one last time:

   ```powershell
   ssh-add -L
   ssh-add -L | ssh nas "umask 077; mkdir -p ~/.ssh; tr -d '\r' >> ~/.ssh/authorized_keys; chmod 700 ~/.ssh; chmod 600 ~/.ssh/authorized_keys"
   ```

6. Log in with `ssh nas` and approve the request in Bitwarden.

If `ssh nas` seems to hang, Bitwarden is probably waiting to be unlocked or for approval, behind another window. If it still asks for a password, check the home folder on the NAS isn't writable by others (`chmod go-w ~`).

Password logins are still enabled, and `sudo` still needs the password, so keep it in Bitwarden too.

## Updating later

From the repo root:

```sh
./update.sh
```

Pulls the latest repo changes (via the same dockerized git, no host install) and redeploys every service. For just a git pull without touching containers, use `./pull.sh` instead. See [Updating](README.md#updating) in the README for details.
