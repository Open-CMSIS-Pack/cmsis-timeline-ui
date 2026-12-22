/**
 * Copyright 2026 Arm Limited
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// generated with AI

'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.join(__dirname, '..');
// Review the upstream license files and distribution scope before changing a version here.
const components = [
  {
    name: '@vscode/codicons', version: '0.0.45', license: 'CC-BY-4.0',
    repository: 'https://github.com/microsoft/vscode-codicons',
    licenses: ['LICENSE', 'LICENSE-CODE'],
    description: 'Codicons by Microsoft Corporation and contributors. Font/content: CC-BY-4.0; code/CSS: MIT.\n' +
      'The upstream LICENSE also attributes the Git Logo to Jason Long under CC-BY-3.0.\n' +
      'The font and CSS are copied unchanged into packages. Standalone HTML rewrites the CSS font URL to embed the unchanged font as a data URL.',
  },
  {
    name: 'ws', version: '8.23.2', license: 'MIT', dev: true,
    repository: 'https://github.com/websockets/ws', licenses: ['LICENSE'],
    description: 'WebSocket implementation, bundled into both local VS Code demos.',
  },
  {
    name: 'yaml', version: '2.9.1', license: 'ISC', dev: true,
    repository: 'https://github.com/eemeli/yaml', licenses: ['LICENSE'],
    description: 'YAML parser/stringifier, bundled into the local SDS Viewer demo.',
  },
  {
    name: '@playwright/test', version: '1.63.0', license: 'Apache-2.0', dev: true, tool: true,
    repository: 'https://github.com/microsoft/playwright',
  },
  {
    name: 'esbuild', version: '0.28.2', license: 'MIT', tool: true,
    repository: 'https://github.com/evanw/esbuild',
  },
];

const normalize = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const readJson = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));

async function inventory(names = components.map((item) => item.name)) {
  const manifest = await readJson(path.join(root, 'package.json'));
  const lock = await readJson(path.join(root, 'package-lock.json'));
  for (const field of ['optionalDependencies', 'peerDependencies']) {
    if (Object.keys(manifest[field] || {}).length || Object.keys(lock.packages[''][field] || {}).length)
      throw new Error(`TPIP: review new ${field} in scripts/tpip.js before regenerating.`);
  }
  const sameKeys = (actual, expected) => JSON.stringify(Object.keys(actual || {}).sort()) ===
    JSON.stringify(expected.sort());
  for (const [field, dev] of [['dependencies', false], ['devDependencies', true]]) {
    const reviewed = components.filter((item) => !!item.dev === dev);
    if (!sameKeys(manifest[field], reviewed.map((item) => item.name)) ||
        !sameKeys(lock.packages[''][field], reviewed.map((item) => item.name)))
      throw new Error(`TPIP: review changed ${field} in scripts/tpip.js before regenerating.`);
    for (const item of reviewed) {
      if (manifest[field][item.name] !== item.version || lock.packages[''][field][item.name] !== item.version)
        throw new Error(`TPIP: review the new version of ${item.name} in scripts/tpip.js.`);
    }
  }
  const entries = await Promise.all(components.map(async (item) => {
    const locked = lock.packages[`node_modules/${item.name}`];
    if (locked?.version !== item.version || locked.license !== item.license)
      throw new Error(`TPIP: review changed lockfile version/license for ${item.name}.`);
    // npm's dev flag describes installation: ws and yaml are still bundled in the local demos.
    if (!item.tool && (Object.keys(locked.dependencies || {}).length ||
        Object.keys(locked.optionalDependencies || {}).length ||
        Object.keys(locked.peerDependencies || {}).some((name) => !locked.peerDependenciesMeta?.[name]?.optional)))
      throw new Error(`TPIP: review new transitive dependencies of ${item.name}.`);
    if (!names.includes(item.name)) return item;
    const dir = path.join(root, 'node_modules', item.name);
    const installed = await readJson(path.join(dir, 'package.json'));
    if (installed.version !== item.version || installed.license !== item.license)
      throw new Error(`TPIP: ${item.name} does not match its reviewed version/license; run npm ci and review changes.`);
    const texts = await Promise.all((item.licenses || []).map(async (file) => ({
      file, text: normalize(await fs.readFile(path.join(dir, file), 'utf8')).trimEnd(),
    })));
    return { ...item, texts };
  }));
  return { manifest, entries };
}

const noticeTitle = 'Third-party notices for cmsis-timeline-ui\n\n';
const noticeSeparator = '\n\n' + '='.repeat(72) + '\n\n';
const noticeHeading = (item) => `${item.name} ${item.version}\nSource: ${item.repository}\n${item.description}\n\n`;
const noticeSection = (item) => noticeHeading(item) +
  item.texts.map(({ file, text }) => `${item.name} — ${file}\n\n${text}`).join('\n\n');
const notices = (entries) => noticeTitle + entries.map(noticeSection).join(noticeSeparator) + '\n';

async function thirdPartyNotices(names) {
  const { entries } = await inventory(names);
  const selected = entries.filter((item) => names.includes(item.name) && !item.tool);
  if (selected.length !== new Set(names).size)
    throw new Error('TPIP: notices requested for an unreviewed distribution dependency.');
  return notices(selected);
}

async function report(entries) {
  const viewer = await readJson(path.join(root, 'packages/viewer-ui/package.json'));
  const extension = await readJson(path.join(root, 'extensions/sds-viewer/package.json'));
  const analyzer = await readJson(path.join(root, 'extensions/analyzer-backends/package.json'));
  const table = (items) => '| Package | Version | Repository | License |\n| --- | --- | --- | --- |\n' +
    items.map((item) => `| ${item.name} | ${item.version} | [Source](${item.repository}) | ${
      item.name === '@vscode/codicons' ? 'CC-BY-4.0 (font/content); MIT (code/CSS); CC-BY-3.0 (Git Logo)' : item.license
    } |`).join('\n');
  return `# TPIP Report for cmsis-timeline-ui

Repository: https://github.com/Open-CMSIS-Pack/cmsis-timeline-ui

Generated for viewer npm package ${viewer.version}, local SDS Viewer demo ${extension.version}, and local analyzer backends demo ${analyzer.version}.
This inventory covers builds from the root package-lock.json. License texts and copyright notices are reproduced in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

## Third-party components

${table(entries.filter((item) => !item.tool))}

These are the third-party components used by the viewer and reference demos below. They have no required transitive runtime dependencies in this build. The workspace lists ws and yaml as development dependencies because they serve the examples; their code is bundled into the local demo backends. Run the demos with F5 in a VS Code Extension Development Host.

## Distribution and use scope

| Output or use | Third-party content | Notices |
| --- | --- | --- |
| Viewer npm archive | Codicons CSS and font | dist/THIRD_PARTY_NOTICES.txt; project license in dist/LICENSE |
| Local SDS Viewer demo | Codicons CSS/font; bundled ws and yaml JavaScript | Repository-root THIRD_PARTY_NOTICES.txt and LICENSE; Codicons notices for HTML export in extensions/sds-viewer/dist/THIRD_PARTY_NOTICES.txt |
| Standalone browser example | Codicons CSS/font and bundled ws JavaScript | LICENSE and THIRD_PARTY_NOTICES.txt in the example output |
| Local analyzer backends demo | Bundled ws JavaScript | Repository-root THIRD_PARTY_NOTICES.txt and LICENSE |
| Standalone HTML export | Codicons CSS and embedded font | Embedded, expandable licenses and third-party notices section |
| Source checkout / reference backends | Dependencies installed separately with npm | Root THIRD_PARTY_NOTICES.txt for the root-lock versions |

Codicons is by Microsoft Corporation and contributors. Its upstream LICENSE includes the Git Logo attribution to Jason Long under CC-BY-3.0; preserve it along with LICENSE-CODE. Packaged CSS and font files are copied unchanged. HTML exports rewrite the CSS font URL to a data URL; the embedded font bytes are unchanged. ws and yaml sources are bundled by esbuild without source patches.

The optional ws peers bufferutil and utf-8-validate are not installed by the root lockfile and are external to the bundles. They are not supplied in these artifacts. Node.js and VS Code are host prerequisites, not included in the packages. Independently installing the example backend manifests can resolve different versions; this report must be reassessed for those installations. Third-party custom view modules or user-supplied recordings require their own provenance and notices.

## Build and test tools

${table(entries.filter((item) => item.tool))}

Playwright runs the standalone browser test. The browser and test runner are development tools only.

esbuild bundles the viewer and local demos. It is a workspace dependency so that the viewer can be built with npm ci --omit=dev; the generated viewer package and HTML exports do not include the build tool. Its transitive and platform-specific dependencies are recorded in package-lock.json; this section is not a complete inventory or approval record for the development environment.

## Maintenance

1. Install the locked dependencies with npm ci.
2. When dependencies change, review the exact installed upstream license files, copyright notices, asset exceptions and distribution scope. Update the reviewed versions and metadata in scripts/tpip.js; include any new transitive or bundled components.
3. Run npm run tpip to regenerate this report and THIRD_PARTY_NOTICES.txt. Run npm run tpip:check to check the full inventory and license texts. These commands require the full npm ci installation. Each viewer or demo build checks the report and the installed components it uses; the viewer-only build continues to support npm ci --omit=dev.
4. Run npm run package, npm run build:sds-viewer and npm run build:analyzer-backends, then inspect the viewer archive, demo bundles and an HTML export. Preserve the supplied notices when redistributing viewer assets or demo code. Review any new delivery path or externally supplied module separately.

This report documents the technical inventory and attribution. Project-specific internal TPIP approvals are maintained separately and are not asserted by this report.
`;
}

async function checkTpip(names) {
  const { entries } = await inventory(names);
  const read = async (file) => normalize(await fs.readFile(path.join(root, file), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    }));
  const stale = (file) => new Error(`TPIP: ${file} is missing or stale. Review the dependencies, then run npm run tpip.`);
  if (await read('TPIP.md') !== await report(entries)) throw stale('TPIP.md');
  const stored = await read('THIRD_PARTY_NOTICES.txt');
  if (!stored.startsWith(noticeTitle) || !stored.endsWith('\n')) throw stale('THIRD_PARTY_NOTICES.txt');
  const sections = stored.slice(noticeTitle.length, -1).split(noticeSeparator);
  const distributed = entries.filter((item) => !item.tool);
  if (sections.length !== distributed.length || distributed.some((item, index) => item.texts
    ? sections[index] !== noticeSection(item)
    : !sections[index].startsWith(noticeHeading(item)))) throw stale('THIRD_PARTY_NOTICES.txt');
}

async function writeTpip() {
  const { entries } = await inventory();
  const markdown = await report(entries);
  await fs.writeFile(path.join(root, 'THIRD_PARTY_NOTICES.txt'), notices(entries.filter((item) => !item.tool)));
  await fs.writeFile(path.join(root, 'TPIP.md'), markdown);
}

async function main() {
  if (process.argv.includes('--check')) {
    await checkTpip();
    console.log('TPIP report and notices are up to date.');
  } else {
    await writeTpip();
    console.log('Updated TPIP.md and THIRD_PARTY_NOTICES.txt.');
  }
}

if (require.main === module) main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { checkTpip, thirdPartyNotices, writeTpip };
