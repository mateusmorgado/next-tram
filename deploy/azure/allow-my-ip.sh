#!/bin/bash
# Your IP changed and SSH times out? This points the NSG's SSH rule at your current IP.
set -euo pipefail
RG="${RG:-rg-nexttram}"
MY_IP="${MY_IP:-$(curl -fsS https://api.ipify.org)}"
az network nsg rule update -g "$RG" --nsg-name nsg-nexttram-web -n Allow-SSH-from-me \
  --source-address-prefixes "$MY_IP" --query "{rule:name, allowedFrom:sourceAddressPrefix}" -o table
