import type { Address } from "viem";
import { AEVUM_FORK_CHAIN_ID, aevumTestnet } from "@aevum-kit/aevum";

export interface FullHouseDeployment {
  address: Address;
  /** Block the contract was mined in. Start event scans here (Aevum serves at most 1,000 blocks per eth_getLogs). */
  deployBlock: bigint;
}

/** The live FullHouse on QDay Aevum testnet (immutable, no admin). See docs/PROOF.md. */
export const FULLHOUSE_AEVUM: FullHouseDeployment = {
  address: "0xd06bcC42EC9Ce7BD5aedebD4C6d9D870713458e4",
  deployBlock: 4711232n,
};

/**
 * Where FullHouse lives on a chain. `make fork` copies Aevum's state, so the same contract is there too
 * (fork chain ID 440050; signatures made there are not valid on the real testnet).
 */
export function fullHouseDeployment(chainId: number): FullHouseDeployment | undefined {
  if (chainId === aevumTestnet.id || chainId === AEVUM_FORK_CHAIN_ID) return FULLHOUSE_AEVUM;
  return undefined;
}
