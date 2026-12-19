// NextTram on one Azure virtual machine, with its own network.
//
//   Internet ──► Public IP (+ DNS name) ──► NIC ──► VM (Ubuntu 24.04: Caddy :443 ──► NextTram :8080)
//                                            │
//                          VNet 10.20.0.0/16 └─ Subnet "web" 10.20.1.0/24, guarded by the NSG
//                                                (allow 80 + 443 from anywhere, 22 only from your IP)
//
// Deploy into a resource group:  az deployment group create -g rg-nexttram -f main.bicep -p sshPublicKey=... sshSourceIp=...
// (deploy.sh does this for you.)

@description('Azure region. germanywestcentral = Frankfurt. Use westeurope if your subscription refuses it.')
param location string = resourceGroup().location

@description('Short prefix for every resource name.')
param name string = 'nexttram'

@description('VM size. Standard_B2ats_v2 (2 vCPU, 1 GB RAM) is in the Azure free account for 12 months (B1s is being retired).')
param vmSize string = 'Standard_B2ats_v2'

@description('Linux user you log in with over SSH.')
param adminUsername string = 'azureuser'

@description('Your SSH public key (the contents of ~/.ssh/id_ed25519.pub). Passwords are switched off.')
param sshPublicKey string

@description('The only IP address allowed to SSH in, e.g. 203.0.113.7. Use "*" only for a quick test.')
param sshSourceIp string

@description('DNS label: the site becomes https://<label>.<region>.cloudapp.azure.com. Must be unique in the region.')
param dnsLabel string = '${name}-${uniqueString(resourceGroup().id)}'

@description('Git repository and branch the VM installs.')
param repoUrl string = 'https://github.com/mateusmorgado/next-tram.git'
param branch string = 'main'

@description('Shut the VM down every evening to save money (HHmm, Berlin time). Empty string = never.')
param autoShutdownTime string = '2300'

var fqdn = '${dnsLabel}.${location}.cloudapp.azure.com'
var cloudInit = replace(replace(replace(loadTextContent('cloud-init.yaml'), '__FQDN__', fqdn), '__REPO__', repoUrl), '__BRANCH__', branch)

// ── Network security group: the firewall in front of the subnet ─────────────────────────────
resource nsg 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: 'nsg-${name}-web'
  location: location
  properties: {
    securityRules: [
      {
        name: 'Allow-HTTP'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: 'Internet'
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRange: '80'
        }
      }
      {
        name: 'Allow-HTTPS'
        properties: {
          priority: 110
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: 'Internet'
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRange: '443'
        }
      }
      {
        name: 'Allow-SSH-from-me'
        properties: {
          priority: 120
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: sshSourceIp
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRange: '22'
        }
      }
      // Everything else inbound from the Internet is denied by Azure's built-in rule "DenyAllInBound" (priority 65500).
    ]
  }
}

// ── Virtual network with one subnet ──────────────────────────────────────────────────────────
resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: 'vnet-${name}'
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.20.0.0/16'] }
    subnets: [
      {
        name: 'snet-web'
        properties: {
          addressPrefix: '10.20.1.0/24'
          networkSecurityGroup: { id: nsg.id }
        }
      }
    ]
  }
}

// ── Public IP with a free Azure DNS name ─────────────────────────────────────────────────────
resource pip 'Microsoft.Network/publicIPAddresses@2024-05-01' = {
  name: 'pip-${name}'
  location: location
  sku: { name: 'Standard' }
  properties: {
    publicIPAllocationMethod: 'Static'
    dnsSettings: { domainNameLabel: dnsLabel }
  }
}

// ── Network interface: plugs the VM into the subnet and the public IP ────────────────────────
resource nic 'Microsoft.Network/networkInterfaces@2024-05-01' = {
  name: 'nic-${name}'
  location: location
  properties: {
    ipConfigurations: [
      {
        name: 'ipconfig1'
        properties: {
          subnet: { id: vnet.properties.subnets[0].id }
          privateIPAllocationMethod: 'Dynamic'
          publicIPAddress: { id: pip.id }
        }
      }
    ]
  }
}

// ── The virtual machine ──────────────────────────────────────────────────────────────────────
resource vm 'Microsoft.Compute/virtualMachines@2024-07-01' = {
  name: 'vm-${name}'
  location: location
  properties: {
    hardwareProfile: { vmSize: vmSize }
    osProfile: {
      computerName: 'vm-${name}'
      adminUsername: adminUsername
      customData: base64(cloudInit)
      linuxConfiguration: {
        disablePasswordAuthentication: true
        ssh: {
          publicKeys: [
            {
              path: '/home/${adminUsername}/.ssh/authorized_keys'
              keyData: sshPublicKey
            }
          ]
        }
        patchSettings: { patchMode: 'ImageDefault' }
      }
    }
    storageProfile: {
      imageReference: {
        publisher: 'Canonical'
        offer: 'ubuntu-24_04-lts'
        sku: 'server'
        version: 'latest'
      }
      osDisk: {
        name: 'osdisk-${name}'
        createOption: 'FromImage'
        managedDisk: { storageAccountType: 'StandardSSD_LRS' }
        deleteOption: 'Delete'
      }
    }
    networkProfile: {
      networkInterfaces: [{ id: nic.id, properties: { deleteOption: 'Delete' } }]
    }
    diagnosticsProfile: { bootDiagnostics: { enabled: true } } // serial console + boot screenshot in the portal
  }
}

// ── Auto-shutdown every evening (Azure DevTest Labs schedule, free) ──────────────────────────
resource shutdown 'Microsoft.DevTestLab/schedules@2018-09-15' = if (!empty(autoShutdownTime)) {
  name: 'shutdown-computevm-${vm.name}'
  location: location
  properties: {
    status: 'Enabled'
    taskType: 'ComputeVmShutdownTask'
    dailyRecurrence: { time: autoShutdownTime }
    timeZoneId: 'W. Europe Standard Time'
    targetResourceId: vm.id
    notificationSettings: { status: 'Disabled' }
  }
}

output url string = 'https://${fqdn}'
output publicIp string = pip.properties.ipAddress
output ssh string = 'ssh ${adminUsername}@${fqdn}'
