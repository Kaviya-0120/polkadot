const { ethers } = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying Protego PVM contracts with:", deployer.address);

  const network = await ethers.provider.getNetwork();
  const isMock = !["polkadot_hub", "westend"].includes(network.name);
  console.log("Network:", network.name, "| Mock PVM:", isMock);

  const GuardianVault = await ethers.getContractFactory("GuardianVault");
  const vault = await GuardianVault.deploy();
  await vault.waitForDeployment();
  console.log("GuardianVault:", await vault.getAddress());

  const RiskRegistry = await ethers.getContractFactory("RiskRegistry");
  const registry = await RiskRegistry.deploy();
  await registry.waitForDeployment();
  console.log("RiskRegistry:", await registry.getAddress());

  const DefenseExecutor = await ethers.getContractFactory("DefenseExecutor");
  const executor = await DefenseExecutor.deploy(await registry.getAddress(), await vault.getAddress());
  await executor.waitForDeployment();
  console.log("DefenseExecutor:", await executor.getAddress());

  const SecurityOracle = await ethers.getContractFactory("SecurityOracle");
  const oracle = await SecurityOracle.deploy(await registry.getAddress(), await executor.getAddress(), isMock);
  await oracle.waitForDeployment();
  console.log("SecurityOracle:", await oracle.getAddress(), "| PVM Mock:", isMock);

  await registry.setDefenseExecutor(await executor.getAddress());
  await vault.setDefenseExecutor(await executor.getAddress());
  await executor.transferOwnership(await oracle.getAddress());
  console.log("Permissions wired");

  const addresses = {
    guardianVault: await vault.getAddress(),
    riskRegistry: await registry.getAddress(),
    defenseExecutor: await executor.getAddress(),
    securityOracle: await oracle.getAddress(),
    pvmPrecompile: "0x0000000000000000000000000000000000000801",
    network: network.name,
    mockPvm: isMock,
    deployedAt: new Date().toISOString(),
  };

  const out = path.join(__dirname, "../../backend/src/contracts/addresses.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(addresses, null, 2));

  const fe = path.join(__dirname, "../../frontend/src/contracts/addresses.json");
  fs.mkdirSync(path.dirname(fe), { recursive: true });
  fs.writeFileSync(fe, JSON.stringify(addresses, null, 2));

  console.log("Saved addresses:", JSON.stringify(addresses, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
