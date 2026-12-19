#!/bin/bash
# Creates NextTram's resource group, network and VM in Azure. Run it in Azure Cloud Shell (Bash):
#   git clone https://github.com/mateusmorgado/next-tram && cd next-tram/deploy/azure && ./deploy.sh
# Settings you can change by putting them in front, e.g.:  LOCATION=westeurope ./deploy.sh
set -euo pipefail

RG="${RG:-rg-nexttram}"
LOCATION="${LOCATION:-germanywestcentral}"
# The VM installs the same branch you cloned here (dev or main).
BRANCH="${BRANCH:-$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo main)}"
KEY="$HOME/.ssh/id_ed25519"

# 1. An SSH key to log in to the VM (Cloud Shell keeps it in your home folder between sessions).
[ -f "$KEY" ] || ssh-keygen -t ed25519 -f "$KEY" -N "" -C "nexttram-azure"

# 2. Only this machine's public IP may use SSH. (Run ./allow-my-ip.sh later when it changes.)
MY_IP="${MY_IP:-$(curl -fsS https://api.ipify.org)}"
echo "SSH will be allowed from: $MY_IP"

# 3. A resource group: the folder every NextTram resource lives in. Deleting it deletes them all.
az group create --name "$RG" --location "$LOCATION" --tags project=nexttram --output none

# 4. Network + VM from main.bicep.
az deployment group create \
  --resource-group "$RG" \
  --name nexttram \
  --template-file main.bicep \
  --parameters sshPublicKey="$(cat "$KEY.pub")" sshSourceIp="$MY_IP" branch="$BRANCH" \
  --query properties.outputs --output json

echo
echo "Done. The VM now installs NextTram by itself; give it about 5 minutes, then open the url above."
echo "Watch it happen:  ssh azureuser@<the DNS name> 'tail -f /var/log/cloud-init-output.log'"
