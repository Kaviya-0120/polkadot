import { useState, useCallback } from "react";
import { ethers } from "ethers";

declare global { interface Window { ethereum?: any; } }

export function useWallet() {
  const [account, setAccount]     = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const connect = useCallback(async () => {
    if (!window.ethereum) { alert("MetaMask not found. Install MetaMask to connect."); return; }
    setConnecting(true);
    try {
      const provider = new ethers.BrowserProvider(window.ethereum);
      await provider.send("eth_requestAccounts", []);
      const signer = await provider.getSigner();
      setAccount(await signer.getAddress());
    } catch (e) {
      console.error("Wallet connect failed:", e);
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => setAccount(null), []);

  return { account, connecting, connect, disconnect };
}
