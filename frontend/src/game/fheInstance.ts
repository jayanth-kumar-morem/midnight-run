// Creates the FHE client used for encryption inputs and decryption:
//  - Sepolia: @zama-fhe/relayer-sdk (web build) against the Zama testnet relayer.
//  - localhost: @fhevm/mock-utils MockFhevmInstance talking to a `npx hardhat node` running the FHEVM mock.
// Both are loaded lazily so the WASM / mock code is only fetched when a game starts.
import type { Hex } from 'viem'
import { CHAIN, NETWORK } from '../config'

export type HandleContractPair = { handle: string; contractAddress: string }

/** The subset of the FhevmInstance API this app uses (shared by the relayer SDK and the mock). */
export interface FheClient {
  publicDecrypt(handles: string[]): Promise<{
    clearValues: Record<string, bigint | boolean | string>
    abiEncodedClearValues: string
    decryptionProof: string
  }>
  createEncryptedInput(contract: string, user: string): {
    add8(v: number | bigint): unknown
    encrypt(): Promise<{ handles: Uint8Array[]; inputProof: Uint8Array }>
  }
  generateKeypair(): { publicKey: string; privateKey: string }
  createEIP712(
    publicKey: string,
    contractAddresses: string[],
    startTimestamp: number,
    durationDays: number,
  ): {
    domain: Record<string, unknown>
    types: { UserDecryptRequestVerification: readonly { name: string; type: string }[] }
    message: Record<string, unknown>
  }
  userDecrypt(
    pairs: HandleContractPair[],
    privateKey: string,
    publicKey: string,
    signature: string,
    contractAddresses: string[],
    userAddress: string,
    startTimestamp: number,
    durationDays: number,
  ): Promise<Record<string, bigint | boolean | string>>
}

let clientPromise: Promise<FheClient> | null = null

export function getFheClient(): Promise<FheClient> {
  if (!clientPromise) {
    clientPromise = (NETWORK === 'localhost' ? createLocalMock() : createSepolia()).catch((e) => {
      clientPromise = null
      throw e
    })
  }
  return clientPromise
}

async function createSepolia(): Promise<FheClient> {
  const { initSDK, createInstance, SepoliaConfig } = await import('@zama-fhe/relayer-sdk/web')
  await initSDK()
  const instance = await createInstance({ ...SepoliaConfig, network: CHAIN.rpcUrl })
  return instance as unknown as FheClient
}

async function createLocalMock(): Promise<FheClient> {
  const [{ MockFhevmInstance }, { JsonRpcProvider, Contract }, { initSDK }] = await Promise.all([
    import('@fhevm/mock-utils'),
    import('ethers'),
    import('@zama-fhe/relayer-sdk/web'),
  ])
  // The mock's user-decrypt path uses the KMS wasm (TKMSPkeKeypair), which must be loaded first.
  await initSDK()
  const provider = new JsonRpcProvider(CHAIN.rpcUrl)
  const meta = (await provider.send('fhevm_relayer_metadata', [])) as {
    chainId: number
    gatewayChainId: number
    ACLAddress: Hex
    KMSVerifierAddress: Hex
    InputVerifierAddress: Hex
  }
  const domainAbi = [
    'function eip712Domain() view returns (bytes1,string,string,uint256,address,bytes32,uint256[])',
  ]
  const kmsDomain = await new Contract(meta.KMSVerifierAddress, domainAbi, provider).eip712Domain()
  const inputDomain = await new Contract(meta.InputVerifierAddress, domainAbi, provider).eip712Domain()
  const instance = await MockFhevmInstance.create(
    provider,
    provider,
    {
      aclContractAddress: meta.ACLAddress,
      chainId: Number(meta.chainId),
      gatewayChainId: Number(meta.gatewayChainId),
      inputVerifierContractAddress: meta.InputVerifierAddress,
      kmsContractAddress: meta.KMSVerifierAddress,
      verifyingContractAddressDecryption: kmsDomain[4] as Hex,
      verifyingContractAddressInputVerification: inputDomain[4] as Hex,
    },
    { inputVerifierProperties: {}, kmsVerifierProperties: {} },
  )
  return instance as unknown as FheClient
}
