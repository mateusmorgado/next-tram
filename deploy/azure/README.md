# NextTram on an Azure virtual machine

A hands-on way to learn Azure: NextTram runs on its own Linux VM, inside its own virtual network, behind a firewall,
with HTTPS. Everything is described in code ([`main.bicep`](main.bicep)), so you can create it, look around, delete it
and create it again in minutes.

The real NextTram keeps running on Vercel. This is a second copy for learning.

**Want to learn it by building each piece yourself? Follow the hands-on [LAB.md](LAB.md)** (Azure Portal and `az`
commands, step by step). The files here are the answer key: they build the same thing in one go.

## What gets built

```
                 Internet
                    │  80 / 443 (anyone)      22 (only your IP)
                    ▼
   ┌─ Resource group  rg-nexttram ─────────────────────────────────────────┐
   │                                                                       │
   │  Public IP  pip-nexttram   → https://nexttram-xxxx.germanywestcentral │
   │      │                        .cloudapp.azure.com                     │
   │      ▼                                                                │
   │  ┌─ Virtual network  vnet-nexttram  10.20.0.0/16 ──────────────────┐  │
   │  │  ┌─ Subnet  snet-web  10.20.1.0/24 ── NSG nsg-nexttram-web ──┐  │  │
   │  │  │   NIC nic-nexttram (10.20.1.4)                            │  │  │
   │  │  │     └─ VM vm-nexttram  (Ubuntu 24.04, Standard_B2ats_v2)   │  │  │
   │  │  │          Caddy :443  ──►  NextTram (Node.js) :8080        │  │  │
   │  │  └───────────────────────────────────────────────────────────┘  │  │
   │  └─────────────────────────────────────────────────────────────────┘  │
   │  Auto-shutdown every night at 23:00                                   │
   └───────────────────────────────────────────────────────────────────────┘
```

| Piece | Azure name | What it does |
|---|---|---|
| Resource group | `rg-nexttram` | A folder for everything below. Delete it and all of it is gone. |
| Virtual network (VNet) | `vnet-nexttram` | Your private network in Azure, address range 10.20.0.0/16. |
| Subnet | `snet-web` | A slice of the VNet (10.20.1.0/24) where the web server lives. |
| Network security group (NSG) | `nsg-nexttram-web` | The firewall on the subnet: lets in 80 and 443 from anyone, 22 (SSH) only from you, blocks the rest. |
| Public IP | `pip-nexttram` | The address the internet reaches, with a free DNS name. |
| Network interface (NIC) | `nic-nexttram` | The VM's network card: connects it to the subnet and the public IP. |
| Virtual machine | `vm-nexttram` | Ubuntu Linux. On first boot, [`cloud-init.yaml`](cloud-init.yaml) installs Node.js, Caddy and NextTram. |
| Auto-shutdown | `shutdown-computevm-vm-nexttram` | Turns the VM off every night so it doesn't cost money while you sleep. |

## Before you start

- An Azure account. The [free account](https://azure.microsoft.com/free/) includes a small B2ats_v2 VM for 12 months.
  Without it, this setup costs roughly 10 € a month while the VM runs (less with the nightly shutdown).
- Nothing to install: everything runs in **Azure Cloud Shell** in your browser.

## One-command version (answer key)

**1. Open Cloud Shell.** Go to [shell.azure.com](https://shell.azure.com) and pick **Bash**.
The first time, it asks for a storage account; "No storage account required" is fine too.

**2. Get the code.** Paste this into Cloud Shell:

```bash
git clone -b dev https://github.com/mateusmorgado/next-tram && cd next-tram/deploy/azure
```

(Once the Azure files are on `main`, you can leave out `-b dev`.)

**3. Deploy.** Paste:

```bash
./deploy.sh
```

It takes about 2 minutes and prints three lines at the end: `url`, `publicIp` and `ssh`.
If it says the region isn't allowed for your subscription, run `LOCATION=westeurope ./deploy.sh` instead.

**4. Wait 5 minutes, then open the `url`.** The VM is installing NextTram by itself.
You can watch it (paste the `ssh` line from step 3, then this):

```bash
tail -f /var/log/cloud-init-output.log
```

When it says `Cloud-init ... finished`, press Ctrl+C and open the url. That's NextTram, served from your VM.

## Look around (this is where the learning is)

Each of these works in Cloud Shell. Try them and compare with what you see in the [Azure portal](https://portal.azure.com) under **Resource groups → rg-nexttram**.

```bash
az resource list -g rg-nexttram -o table                       # everything that was created
az network vnet show -g rg-nexttram -n vnet-nexttram -o jsonc   # the network and its subnet
az network nsg rule list -g rg-nexttram --nsg-name nsg-nexttram-web -o table   # your firewall rules
az network nic list-effective-nsg -g rg-nexttram -n nic-nexttram -o table      # the rules that really apply, incl. Azure's defaults
az vm show -g rg-nexttram -n vm-nexttram -d -o table            # VM size, state, public and private IP
```

On the VM (after `ssh ...`):

```bash
systemctl status nexttram caddy     # both services running?
journalctl -u nexttram -f           # NextTram's log, live
curl localhost:8080/healthz         # the app answers inside the VM
ip addr show eth0                   # the private IP from the subnet (10.20.1.x); the VM never sees its public IP
```

Small experiments:

- **Firewall:** in the portal, open the NSG, change `Allow-HTTPS` to **Deny**, reload the site (it hangs), change it back.
- **Resize:** `az vm resize -g rg-nexttram -n vm-nexttram --size Standard_B2als_v2` (the VM restarts; check `free -h` afterwards).
- **Change and redeploy:** edit something in `main.bicep`, run `./deploy.sh` again. Azure only changes what's different.
- **Preview a change first:** `az deployment group what-if -g rg-nexttram -f main.bicep -p sshPublicKey="$(cat ~/.ssh/id_ed25519.pub)" sshSourceIp=$(curl -s https://api.ipify.org)`

## Everyday commands

| I want to… | Run |
|---|---|
| Start the VM (e.g. in the morning after auto-shutdown) | `az vm start -g rg-nexttram -n vm-nexttram` |
| Stop it and stop paying for compute | `az vm deallocate -g rg-nexttram -n vm-nexttram` |
| Get the newest NextTram on the VM | `ssh azureuser@<dns name> sudo nexttram-update` |
| SSH times out (your IP changed) | `./allow-my-ip.sh` |
| Delete everything | `az group delete -n rg-nexttram --yes` |

Note: `az vm stop` only powers off and Azure still bills the VM. `deallocate` (or the auto-shutdown) releases it.
The public IP is static, so it stays the same after a restart (it costs a few cents a day even while the VM is off).

## Optional settings

Favorites sync, the personal code for Alexa/Siri and the call counter need the same Upstash Redis variables as on
Vercel. Without them the app works fully and the assistants answer for the default stop. To add them, on the VM:

```bash
sudo nano /etc/nexttram.env      # remove the # in front of the lines and paste the values
sudo systemctl restart nexttram
```

## How it fits together

- `main.bicep` describes the Azure resources. Bicep is Azure's own infrastructure-as-code language;
  Azure turns it into an ARM template and creates everything in the right order.
- `cloud-init.yaml` is handed to the VM as "custom data" and runs once on first boot (installs, clones, builds, starts).
- `scripts/server.ts` in the repo is a small Node.js server that does what Vercel does for NextTram:
  serves `dist/`, runs the `api/` functions and applies the headers and rewrites from `vercel.json`.
  You can also run it on your PC: `npm run build && npm run serve`.
- Caddy sits in front and gets a free HTTPS certificate for the `cloudapp.azure.com` name automatically.
