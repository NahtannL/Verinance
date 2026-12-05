# Verinance

Verinance is a Next.js inventory and finance workspace backed by PostgreSQL. Signed-out visitors see a read-only sample. Anyone who can reach the registration page can create a private workspace.

## Files needed to host the site

| Files in this repository | What the server uses them for |
| --- | --- |
| `app/`, `components/`, `lib/` | Pages, API routes, styles, icon, UI, authentication, and database access. Copy all files under these directories. |
| `package.json`, `package-lock.json` | npm commands and the exact dependency versions to install on the VM. |
| `next.config.mjs`, `tsconfig.json` | Next.js and TypeScript build settings. |
| `scripts/migrate.mjs`, `db/001_initial.sql` through `db/012_dated_payout_sequences.sql` | Create and upgrade the schema. Keep all numbered files under `db/`. |
| `.env.example`, `deploy/create-database.psql` | Templates for the private server settings and the initial database role and database. |
| `deploy/verinance.service` | Starts the production server at boot in the systemd setup below. |

The VM creates `node_modules/`, `.next/`, and `next-env.d.ts` during installation and build. Create `.env.local` privately on the VM. PostgreSQL stores accounts, inventory, and uploaded invoices. A fresh database starts empty.

The repository also includes the local database helper, tests, Playwright configuration, Git ignore rules, and contributor instructions. These support development and verification.

## Host on a Proxmox VM

The example runs inside a **Debian 13** guest with sudo access. PostgreSQL and Caddy run on the same VM as the app. Browsers connect to Caddy over HTTPS. Caddy forwards requests to Next.js on `127.0.0.1:3000`, and Next.js connects to PostgreSQL on `127.0.0.1:5432`. [Debian PostgreSQL package](https://packages.debian.org/trixie/postgresql) · [Debian Caddy package](https://packages.debian.org/trixie/caddy)

### 1. Install the software

Run these commands in the guest. For a separately managed database, you can omit the `postgresql` package and its service command.

```bash
sudo apt update
sudo apt install -y git curl ca-certificates xz-utils openssl nano postgresql caddy
sudo systemctl enable --now postgresql
```

Verinance requires **Node.js 24.10.0 or newer** for its password hashing code. The service file uses `/usr/local/bin/npm`. If a compatible system-wide installation already exists elsewhere, adjust `ExecStart` and `PATH` in the service file. For a new VM, this example installs an official Node 24 binary. You can substitute a newer 24.x patch release. [Node.js 24 release downloads and checksums](https://nodejs.org/dist/latest-v24.x/)

```bash
(
  set -eu
  node_version=v24.22.3
  case "$(dpkg --print-architecture)" in
    amd64) node_arch=x64 ;;
    arm64) node_arch=arm64 ;;
    *) echo "Select the Node.js build for this VM architecture." >&2; exit 1 ;;
  esac
  cd "$(mktemp -d)"
  archive="node-${node_version}-linux-${node_arch}.tar.xz"
  release="https://nodejs.org/dist/${node_version}"
  curl -fsSLO "$release/$archive"
  curl -fsSLO "$release/SHASUMS256.txt"
  sha256sum --ignore-missing -c SHASUMS256.txt
  sudo tar -xJf "$archive" -C /usr/local --strip-components=1
)
/usr/local/bin/node --version
/usr/local/bin/npm --version
```

### 2. Copy the project to the VM

Create the service account and an empty application directory on first installation. Enter the repository's clone URL when prompted. For a private repository, give the cloning account read access, or transfer the contents of this folder to `/srv/verinance` with ownership `verinance:verinance`. Include the hidden `.env.example` file.

```bash
sudo useradd --system --user-group --create-home --home-dir /var/lib/verinance --shell /usr/sbin/nologin verinance
sudo install -d -o verinance -g verinance -m 0755 /srv/verinance
read -r -p "GitHub clone URL: " repo_url
sudo -Hu verinance git clone "$repo_url" /srv/verinance
cd /srv/verinance
```

Run the remaining app commands from `/srv/verinance`.

### 3. Set up PostgreSQL and the account key

**New database on this VM.** Run the template once as the PostgreSQL administrator. It creates the `verinance` login, prompts privately for its password, and makes it the owner of a database named `verinance`. A random password saved in your password manager works here. The application role needs permission to create and alter objects in its own schema.

```bash
sudo -u postgres psql -X -d postgres -f /srv/verinance/deploy/create-database.psql
```

**Existing PostgreSQL server.** Use the database, schema privileges, role, and password supplied by its administrator. For a remote database, use the connection URL example with `sslmode=verify-full` and a hostname matching its certificate. For a private certificate authority, make its CA certificate available to Node with `NODE_EXTRA_CA_CERTS` at process startup for both the migration and the service.

Create the private settings file once. For a fresh database, generate the account key and paste it into `ACCOUNT_KEY`. Set `DATABASE_URL` to the connection URL with the password you chose. Percent-encode special characters in the username and password portions of the URL.

```bash
sudo -Hu verinance install -m 0600 .env.example .env.local
openssl rand -base64 32
sudo -Hu verinance nano .env.local
```

**Bringing existing accounts to the VM requires their original `ACCOUNT_KEY`.** Restore the database backup into an empty database and set that key before running migrations. It decrypts profiles and enables sign-in lookups. Store a separate private backup of the key.

### 4. Build and start Verinance

Install the build dependencies, apply the schema migrations, and compile the site. Installing the service enables startup after a VM reboot.

```bash
sudo -Hu verinance npm ci --include=dev &&
  sudo -Hu verinance npm run db:migrate &&
  sudo -Hu verinance npm run build
```

After the build succeeds, start the service and check the application directly from the VM.

```bash
sudo install -m 0644 deploy/verinance.service /etc/systemd/system/verinance.service
sudo systemctl daemon-reload
sudo systemctl enable --now verinance
sudo systemctl status verinance --no-pager
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/
```

The home page should return `200`. If startup fails, inspect `sudo journalctl -u verinance -n 80 --no-pager`.

### 5. Enable HTTPS and verify sign-in

Production sign-in uses a Secure cookie. Edit `/etc/caddy/Caddyfile` and add the site block for your network. For a new VM, replace the packaged welcome site. Keep any other sites you already host.

**Public hostname.** Replace `inventory.example.com` with your domain. Point its DNS records to your public address and allow TCP ports 80 and 443 through the router and firewalls to Caddy. Keep the app and database ports private. Caddy obtains and renews the certificate. [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)

```caddyfile
inventory.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

**LAN-only hostname.** Point a local DNS record such as `inventory.home.arpa` at the VM's private IP. Allow LAN clients to reach Caddy and use its internal certificate authority. After Caddy loads the configuration, install its **public root certificate** in the trust store of each client. The packaged service normally stores that certificate at `/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt`. [Caddy local HTTPS with systemd](https://caddyserver.com/docs/running#local-https-with-systemd)

```caddyfile
inventory.home.arpa {
    tls internal
    reverse_proxy 127.0.0.1:3000
}
```

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
```

Open your HTTPS hostname in a browser. The home page should show the read-only preview. Register the first account, sign out, then sign back in. A private workspace that persists after refresh verifies the database, account key, cookie, and proxy together.

## Back up and update

For the same-VM PostgreSQL setup, run this as the VM administrator to write a private database backup in your home directory. Store a copy off the VM and back up the matching `ACCOUNT_KEY` separately. Restoring both recovers accounts, their workspaces, and invoices.

```bash
(umask 077 && sudo -u postgres pg_dump -Fc verinance > "$HOME/verinance-$(date +%F-%H%M%S).dump")
```

For an update, take a backup, then run the following during a maintenance window. The migration command skips versions already applied. The service starts after a successful build and migration. A folder transferred by hand can receive updated source files in place of `git pull`; preserve its private `.env.local`.

```bash
cd /srv/verinance
sudo systemctl stop verinance &&
  sudo -Hu verinance git pull --ff-only &&
  sudo -Hu verinance npm ci --include=dev &&
  sudo -Hu verinance npm run build &&
  sudo -Hu verinance npm run db:migrate &&
  sudo systemctl start verinance
```

## Local development

Use a separate checkout for development. Run `npm ci`, then `npm run db:local` in that checkout. On first use the helper sets up its own PostgreSQL instance on `127.0.0.1:55432` and creates a private `.env.local`. Leave it running, start `npm run dev` in a second terminal, and open the local address it prints.

## Record a purchase and sale

1. Add the product and its selling price under **Products**.
2. Add a credit card under **Financials**, then create a **Supplier**. Open the supplier to edit its cashback rate, or select **Edit rewards** for a credit card in **Financials**. Both editors use the same saved rules.
3. Record a **Supplier order** with the quantity and unit cost. New orders start as **Ordered**. Select **Received** when the goods arrive. Optionally upload a PDF, PNG or JPEG invoice up to 5 MB.
4. Record a **Purchaser order** with a customer and products available on the selected sale date. Payment defaults to **Pending**. Open the order to see which purchase lots supplied each item.

Dollar amounts are stored in cents. Supplier orders earn cashback at either status. Received orders add stock to Inventory. Existing supplier orders retain their received inventory during migration. A sale consumes the cheapest eligible units first, with equal prices ordered by purchase date and then receipt sequence. Allocations, sale prices and cashback are recorded with the order. Gross profit is recognized on the sale date. Cashback has its own card. Bank and card balances are entered manually. Supplier and purchaser orders can include named charges and payments. Charges increase the order total. Payments reduce the amount charged to the card or included in a payout. Purchaser payments preserve the full sales revenue. Payouts are grouped by purchaser in independently collapsible sections. Pending payouts are numbered by expected date (for example, `Avery Pending Payout 1`), and completed payouts by completion date (`Avery Payout 1`). Backdating, completing, reopening, moving, or deleting a payout renumbers the affected records. A payout entering a date follows the payouts already on that date. Existing pending payouts inherit their latest linked order date. A pending payout without a recorded date is marked **Expected date needed** until you enter a date. An optional override replaces the linked-order subtotal. Payouts without orders use a manual amount. Completing a payout with a date marks its orders Paid. Removing that payout returns them to Pending.

A merchant override takes precedence over the card default. A card can also specify a rate for orders strictly above a dollar threshold. A qualifying order earns the higher applicable rate once. Changing a reward rule preserves the rate on recorded orders. Editing an order’s supplier, card or total recalculates its rate. Correcting the unit cost of a received lot updates the cost of goods sold for purchaser orders that used it.

Deleting a record opens an impact preview. Errors appears while a credit card needs replacement, a payout deduction needs approval, or a historical payment or duplicate payout link needs review.

## Verification

- `npm run typecheck` and `npm run build` check types and the production bundle.
- `npm test` runs integration tests against a fresh PostgreSQL database.
- After building, run `npx playwright install chromium webkit` and `npm run test:browser` for end-to-end and accessibility checks. An installed Chromium-compatible browser can be selected with `BROWSER_BIN`.
- Tests create and drop their own randomly named databases. The configured PostgreSQL role needs database creation privileges for these tests. Set `TEST_DATABASE_URL` to use a separate test server. Browser tests use HTTPS on port 3319 and generate a temporary local certificate with OpenSSL.
