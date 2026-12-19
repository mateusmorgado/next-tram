# Azure lab: build NextTram's server by hand

You build every piece yourself, one step at a time: a resource group, a network, a firewall, a public address
and a Linux VM. Then you log in to the VM, install Node.js, run NextTram and put HTTPS in front of it.

Each step has:

- **Why:** what the piece is for
- **Portal:** clicks in [portal.azure.com](https://portal.azure.com) (the main path)
- **CLI:** the same step as an `az` command, for [Cloud Shell](https://shell.azure.com) (Bash). Pick one path for the whole lab.
- **Check:** how you know it worked

The finished result looks like this:

```
Internet ──► Public IP pip-nexttram (nexttram-mateus.germanywestcentral.cloudapp.azure.com)
                 │
   VNet vnet-nexttram 10.20.0.0/16
     └─ Subnet snet-web 10.20.1.0/24  ◄── NSG nsg-nexttram-web: 80 + 443 from anyone, 22 only from you
          └─ NIC ─ VM vm-nexttram (Ubuntu 24.04, Standard_B1s)
                     Caddy :443 (HTTPS) ──► NextTram node server :8080 (app + /api)
```

Time: about 1.5 hours. Cost: see step 0. Stuck? The finished version is [`main.bicep`](main.bicep) +
[`cloud-init.yaml`](cloud-init.yaml) (the answer key), and `./deploy.sh` builds it all in one go.

---

## Part 1: Azure resources

### Step 0. Put a budget alarm on your subscription

**Why:** Azure bills by the hour. A budget emails you before a forgotten resource gets expensive.
This lab stays in the free account if you have one (Standard_B1s VM and a small disk for 12 months). Without the free
account it costs about 10 € a month while everything exists, and nothing once you delete it in step 13.

**Portal:** search **Cost Management** → **Budgets** → **+ Add**. Scope: your subscription. Amount: **5** (€).
Alert condition: **Actual**, **80 %**, your email. Create.

**CLI:** none needed (budgets are easier in the portal).

**Check:** the budget shows up under Budgets with 0 € spent.

### Step 1. Resource group

**Why:** a resource group is a folder for resources that live and die together. Everything in this lab goes in
`rg-nexttram`, so deleting it at the end removes all of it. The region decides which data centre runs it:
`germanywestcentral` is Frankfurt.

**Portal:** search **Resource groups** → **+ Create**. Name `rg-nexttram`, region **(Europe) Germany West Central**.
Review + create → Create.

**CLI:** first set a few variables. (If Cloud Shell restarts later, paste this block again.)

```bash
RG=rg-nexttram
LOC=germanywestcentral
DNS_LABEL=nexttram-mateus
MY_IP=$(curl -s https://api.ipify.org)   # this Cloud Shell's public IP, used for SSH in the CLI path
az group create -n $RG -l $LOC
```

**Check:** `az group show -n rg-nexttram -o table` shows it with `Succeeded`. If Germany West Central is refused for
your subscription, use West Europe everywhere instead.

### Step 2. Virtual network and subnet

**Why:** a virtual network (VNet) is your own private network in Azure. Nothing outside can reach into it unless you
allow it. `10.20.0.0/16` means "every address from 10.20.0.0 to 10.20.255.255" (65,536 addresses). A subnet is a slice
of it; `snet-web` gets `10.20.1.0/24` (256 addresses, Azure keeps 5 of them). Real setups have more subnets (web, database…),
each with its own firewall rules.

**Portal:** search **Virtual networks** → **+ Create**. Resource group `rg-nexttram`, name `vnet-nexttram`, same region.
On the **IP addresses** tab: change the address space to `10.20.0.0/16`, delete the `default` subnet and
**+ Add a subnet**: name `snet-web`, starting address `10.20.1.0`, size `/24`. Leave the other tabs as they are. Create.

**CLI:**

```bash
az network vnet create -g $RG -n vnet-nexttram --address-prefixes 10.20.0.0/16 \
  --subnet-name snet-web --subnet-prefixes 10.20.1.0/24
```

**Check:** `az network vnet subnet list -g $RG --vnet-name vnet-nexttram -o table` shows `snet-web` with `10.20.1.0/24`.

### Step 3. Network security group (the firewall)

**Why:** a network security group (NSG) is a list of allow/deny rules, checked from the lowest priority number up.
Azure adds hidden default rules at the bottom; the last one denies all inbound traffic from the internet. So you only
add what should get in: web traffic (80 for HTTP, 443 for HTTPS) from anyone, and SSH (22) only from your own IP,
because SSH open to the world gets attacked within minutes.

**Your IP:** on your PC, open [api.ipify.org](https://api.ipify.org). That number is your public IP. (In the CLI path,
step 1 already stored the Cloud Shell's IP in `$MY_IP`, because there you SSH from Cloud Shell.)

**Portal:** search **Network security groups** → **+ Create**. Name `nsg-nexttram-web`, rg-nexttram, same region. Create.
Open it → **Settings → Inbound security rules → + Add**, three times:

| Name | Source | Source IP | Destination port | Protocol | Action | Priority |
|---|---|---|---|---|---|---|
| `Allow-HTTP` | Service Tag → Internet | | 80 | TCP | Allow | 100 |
| `Allow-HTTPS` | Service Tag → Internet | | 443 | TCP | Allow | 110 |
| `Allow-SSH-from-me` | IP Addresses | your IP | 22 | TCP | Allow | 120 |

Then **Settings → Subnets → + Associate**: vnet-nexttram, snet-web. Now the rules guard the whole subnet.

**CLI:**

```bash
az network nsg create -g $RG -n nsg-nexttram-web
az network nsg rule create -g $RG --nsg-name nsg-nexttram-web -n Allow-HTTP  --priority 100 \
  --source-address-prefixes Internet --destination-port-ranges 80  --protocol Tcp --access Allow
az network nsg rule create -g $RG --nsg-name nsg-nexttram-web -n Allow-HTTPS --priority 110 \
  --source-address-prefixes Internet --destination-port-ranges 443 --protocol Tcp --access Allow
az network nsg rule create -g $RG --nsg-name nsg-nexttram-web -n Allow-SSH-from-me --priority 120 \
  --source-address-prefixes $MY_IP --destination-port-ranges 22 --protocol Tcp --access Allow
az network vnet subnet update -g $RG --vnet-name vnet-nexttram -n snet-web --network-security-group nsg-nexttram-web
```

**Check:** `az network nsg rule list -g $RG --nsg-name nsg-nexttram-web -o table` lists your 3 rules. Add
`--include-default` to also see Azure's hidden ones, including `DenyAllInBound`.

### Step 4. Public IP address with a DNS name

**Why:** the VM only gets a private address (10.20.1.x) from the subnet. A public IP is the address the internet can
reach. **Static** keeps it the same after restarts. The DNS name label gives you a free name,
`<label>.germanywestcentral.cloudapp.azure.com`, which you need later for the HTTPS certificate.

**Portal:** search **Public IP addresses** → **+ Create**. rg-nexttram, name `pip-nexttram`, SKU **Standard**,
assignment **Static**, DNS name label `nexttram-mateus` (if it's taken, add a number). Create.

**CLI:**

```bash
az network public-ip create -g $RG -n pip-nexttram --sku Standard --allocation-method Static --dns-name $DNS_LABEL
```

**Check:** `az network public-ip show -g $RG -n pip-nexttram --query "{ip:ipAddress, name:dnsSettings.fqdn}" -o table`
shows an IP and the full DNS name. Write the name down: it's your site's address.

### Step 5. The virtual machine

**Why:** the VM is a Linux computer in Azure's data centre. It connects to the network through a network interface
(NIC), which ties together the subnet (private IP) and the public IP. You log in with an SSH key instead of a password.
Standard_B1s (1 CPU, 1 GB RAM) is small and cheap and enough for NextTram. Auto-shutdown turns it off at night.

**Portal:** search **Virtual machines** → **+ Create → Azure virtual machine**.

- **Basics:** rg-nexttram, name `vm-nexttram`, same region, availability options **No infrastructure redundancy required**,
  image **Ubuntu Server 24.04 LTS - x64 Gen2**, size **Standard_B1s** (click "See all sizes" if it isn't listed).
  Authentication **SSH public key**, username `azureuser`, **Generate new key pair**, key name `vm-nexttram_key`.
  Public inbound ports: **None** (your NSG on the subnet already handles that).
- **Disks:** OS disk type **Standard SSD**, tick **Delete with VM**.
- **Networking:** virtual network `vnet-nexttram`, subnet `snet-web`, public IP `pip-nexttram`,
  NIC network security group **None** (again: the subnet's NSG is enough).
- **Management:** tick **Enable auto-shutdown**, 11:00 PM, time zone (UTC+01:00) Amsterdam, Berlin…
- **Review + create → Create**, then **Download private key and create resource**. Keep the `.pem` file: it's your key.

**CLI:** (the key pair is created in Cloud Shell's `~/.ssh`)

```bash
az network nic create -g $RG -n nic-nexttram --vnet-name vnet-nexttram --subnet snet-web --public-ip-address pip-nexttram
az vm create -g $RG -n vm-nexttram --nics nic-nexttram --image Ubuntu2404 --size Standard_B1s \
  --admin-username azureuser --generate-ssh-keys --storage-sku StandardSSD_LRS --os-disk-delete-option Delete
az vm auto-shutdown -g $RG -n vm-nexttram --time 2200   # in UTC = 23:00 Berlin in winter
```

**Check:** `az vm show -g $RG -n vm-nexttram -d --query "{state:powerState, private:privateIps, public:publicIps}" -o table`
shows `VM running`, a private IP like `10.20.1.4` and your public IP.

---

## Part 2: Inside the VM

### Step 6. Log in with SSH

**Why:** SSH gives you a terminal on the VM. It only works from the IP you allowed in step 3.

**Portal path, from Windows PowerShell on your PC** (Windows has `ssh` built in). The first line makes the key file
private, which `ssh` insists on:

```powershell
icacls "$HOME\Downloads\vm-nexttram_key.pem" /inheritance:r /grant:r "$($env:USERNAME):R"
ssh -i "$HOME\Downloads\vm-nexttram_key.pem" azureuser@nexttram-mateus.germanywestcentral.cloudapp.azure.com
```

**CLI path, from Cloud Shell:** `ssh azureuser@$DNS_LABEL.$LOC.cloudapp.azure.com`

Type `yes` the first time.

**Check:** the prompt changes to `azureuser@vm-nexttram:~$`. Try `ip addr show eth0`: the VM only knows its private
10.20.1.x address. Azure translates the public IP to it at the edge.

**SSH hangs?** Your IP probably changed. Update the rule's source IP in the NSG (step 3) and try again.

All following commands run **on the VM**.

### Step 7. Updates, swap and Node.js

**Why:** a fresh VM needs its security updates. 1 GB RAM is tight for building the app, so you add 1 GB of swap
(disk used as extra memory). NextTram needs Node.js 22.18 or newer, which Ubuntu doesn't ship, so it comes from NodeSource.

```bash
sudo apt update && sudo apt -y upgrade
sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt install -y nodejs git
```

**Check:** `node -v` prints `v22.18` or higher, and `free -h` shows 1.0G of swap.

### Step 8. Get NextTram and run it

**Why:** this is the same code as on Vercel. On Vercel, the `api/` folder runs as serverless functions. On a VM there
is no Vercel, so `npm run serve` starts one Node.js server that does both jobs: it serves the app and runs the same
`api/` code (Siri, Alexa, MCP…). It listens only on 127.0.0.1 (inside the VM); step 10 puts HTTPS in front.

```bash
sudo git clone -b dev https://github.com/mateusmorgado/next-tram /opt/nexttram
sudo chown -R azureuser: /opt/nexttram
cd /opt/nexttram
npm ci
npm run build
npm run serve &
```

(Once the Azure files are merged into `main`, you can leave out `-b dev`.)

**Check:**

```bash
curl localhost:8080/healthz          # ok
curl "localhost:8080/api/say?lang=en"  # a spoken sentence about the next tram, from the API
```

Then stop the test server with `kill %1`. Notice that the site still isn't reachable from your browser: nothing listens
on 80 or 443 yet.

### Step 9. Run it as a service

**Why:** right now the app stops when you log out. systemd is Linux's service manager: it starts the app at boot
and restarts it if it crashes.

```bash
sudo tee /etc/systemd/system/nexttram.service > /dev/null <<'EOF'
[Unit]
Description=NextTram
After=network-online.target

[Service]
User=azureuser
WorkingDirectory=/opt/nexttram
Environment=HOST=127.0.0.1 PORT=8080
ExecStart=/usr/bin/node scripts/server.ts
Restart=always

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now nexttram
```

**Check:** `systemctl status nexttram` says `active (running)`. `journalctl -u nexttram -f` shows its log live (Ctrl+C to leave).

### Step 10. HTTPS with Caddy

**Why:** browsers (and installing the app as a PWA) need HTTPS. Caddy is a web server that fetches a free certificate
from Let's Encrypt by itself. It listens on 80 and 443 (the ports your NSG opened) and passes every request to the app
on 8080. This pattern is called a reverse proxy.

Put your DNS name from step 4 in the first line, then paste the rest:

```bash
DNS=nexttram-mateus.germanywestcentral.cloudapp.azure.com
sudo apt install -y caddy
echo "$DNS {
  encode gzip
  reverse_proxy 127.0.0.1:8080
}" | sudo tee /etc/caddy/Caddyfile
sudo systemctl restart caddy
```

**Check:** open `https://<your DNS name>` in your browser. NextTram, from your own VM, with a padlock. If the page
doesn't load, `journalctl -u caddy -n 50` shows why (usually: wrong name, or port 80 blocked in the NSG).

---

## Part 3: Understand it

### Step 11. Experiments

1. **Break the firewall:** in the portal, open the NSG and change `Allow-HTTPS` to **Deny**. Reload the site: it hangs.
   Change it back. That's what the NSG does.
2. **Effective rules:** open the VM → **Networking → Network settings**. You see your rules plus Azure's defaults,
   exactly as they apply to the NIC. (CLI: `az network nic list-effective-nsg -g $RG -n nic-nexttram -o table`.)
3. **Private vs public:** on the VM, `curl -s https://api.ipify.org` shows the public IP, while `ip addr` shows only the
   private one.
4. **Resize:** stop the VM, change its size to Standard_B2s, start it, and run `nproc` (2 CPUs now). Change it back,
   because B2s isn't free.
5. **Compare with the answer key:** read [`main.bicep`](main.bicep). It's every step you just clicked, as code.
   That's infrastructure as code: the same setup, repeatable, in two minutes.

### Step 12. Update the app

When there's new code on GitHub, on the VM:

```bash
cd /opt/nexttram && git pull && npm ci && npm run build && sudo systemctl restart nexttram
```

### Step 13. Stop or clean up

- **Pause:** VM → **Stop**. In the portal, Stop also deallocates, so Azure stops billing for the VM.
  (`az vm stop` alone does not; use `az vm deallocate`.) The disk and the static IP still cost a little.
- **Delete everything:** Resource groups → rg-nexttram → **Delete resource group**, or
  `az group delete -n rg-nexttram --yes`. Afterwards, try `./deploy.sh` to see the same thing rebuilt from code.

---

## Later chapter: Azure Functions

On Vercel, NextTram's `api/` runs as serverless functions: code that starts only when a request comes in, with no server
to manage. Azure's version of that is **Azure Functions**. It is a different service from a VM (you can't run "Functions
inside a VM"; the node server in step 8 does that job here). A later lab can move the API to Azure Functions plus
**Static Web Apps** for the front end, and compare: VM (you manage everything) vs. serverless (Azure manages everything).
