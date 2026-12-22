// What has been checked and what hasn't. Counts come from data/facts.ts, addresses from deployments/unichain.json;
// docs/THREATS.md (D-48 for the small maker) and the README's "Not audited" say the second list.
import { GUARD, HOOK, LENS } from '../chain/constants.ts'
import { FACTS } from '../data/facts.ts'

const CONTRACTS = [['Hook', HOOK], ['Quote lens', LENS], ['Maker’s guard', GUARD]] as const

export default function Checks() {
  return (
    <section id="checks" data-river="right">
      <div className="left">
        <h2>What has been checked, and what hasn’t</h2>
        <div className="two">
          <div>
            <h3>Checked</h3>
            <ul>
              <li>{FACTS.contractTests.count} contract tests</li>
              <li>{FACTS.attackScenarios.count} attack scenarios</li>
              <li>Both live swaps match their quotes exactly</li>
              <li>No owner, no admin key</li>
            </ul>
          </div>
          <div>
            <h3>Not covered</h3>
            <ul>
              <li>No outside audit</li>
              <li>Test tokens with no value</li>
              <li>No fee-on-transfer tokens</li>
              <li>A rival can push a small maker out for a block</li>
            </ul>
          </div>
        </div>
        <table>
          <tbody>
            {CONTRACTS.map(([name, address]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td className="a num">{address}</td>
                <td><a href={`https://uniscan.xyz/address/${address}#code`}>Read the code</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
