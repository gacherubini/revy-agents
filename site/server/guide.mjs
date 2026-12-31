// The address of a guide of this project, for a link on the screen: the guides live in the repo this installation came from, and its address
// is that of the server installer, in one place only. Without it (null), the sentence goes without a link.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { raizDoMotor } from '../../ops/common/roots.mjs';

let repo;
// `pages`: { pt, en }, each a path in the repo and the title inside it.
export function guideAddress(pages, language) {
  if (repo === undefined) try { repo = /^REPO=(https:\/\/github\.com\/[\w.-]+\/[\w.-]+?)(?:\.git)?$/m.exec(readFileSync(join(raizDoMotor(), 'ops', 'install-vps.sh'), 'utf8'))?.[1] ?? null; } catch { repo = null; }
  return repo && `${repo}/blob/main/${pages[language] ?? pages.pt}`;
}
