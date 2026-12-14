export function HowItWorks() {
  return (
    <section className="panel how" aria-labelledby="how-title">
      <h2 id="how-title">How the secret is kept</h2>
      <p className="insight">
        On a public chain, a hidden mover needs someone to hold the secret, and commit-reveal lets that someone
        teleport undetected until the end. Here the contract is both the hider and the referee. It moves Tinsel on a
        ciphertext that no address, not even the deployer, is allowed to decrypt.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Value</th>
              <th scope="col">Type</th>
              <th scope="col">Who may decrypt (ACL)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Tinsel’s position</td>
              <td>euint32 (one-hot)</td>
              <td>
                Solo: <b>no address</b>, contract only (<code>FHE.allowThis</code>). PvP: the fugitive’s wallet only.
              </td>
            </tr>
            <tr>
              <td>Position on turns 3, 6, 9</td>
              <td>that turn’s handle</td>
              <td>Everyone (<code>makePubliclyDecryptable</code>), only for that one handle</td>
            </tr>
            <tr>
              <td>“Caught?” bit</td>
              <td>ebool</td>
              <td>Everyone, after every Wardens’ turn: one bit, nothing else</td>
            </tr>
            <tr>
              <td>Escape route (trail)</td>
              <td>euint32[]</td>
              <td>Everyone, only after the game is resolved</td>
            </tr>
            <tr>
              <td>Step randomness</td>
              <td>euint8 (FHE.randEuint8)</td>
              <td>Nobody, never stored</td>
            </tr>
            <tr>
              <td>Wardens, turn, result</td>
              <td>plaintext</td>
              <td>Everyone</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="fineprint">
        The outcome is settled with <code>resolve</code>. It checks Zama’s KMS signatures over the decrypted
        “caught” bit onchain (<code>FHE.checkSignatures</code>) against the handle stored in the contract. Trust
        assumption: Zama’s threshold KMS and coprocessor. No address is ever granted access to Tinsel’s position in
        solo. Tinsel’s step is a flee-biased random walk, not a uniform one.
      </p>
    </section>
  )
}
