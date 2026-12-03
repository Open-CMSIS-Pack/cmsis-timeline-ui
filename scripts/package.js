'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createVSIX } = require('@vscode/vsce');
const { build, root } = require('./build');

async function main(example = 'sds-viewer') {
  const artifacts = path.join(root, 'artifacts');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'timeline-example-vsix-'));
  try {
    const project = await build(example, path.join(temp, 'dist'));
    const manifest = require(path.join(project, 'package.json'));
    await fs.mkdir(artifacts, { recursive: true });
    await Promise.all([
      fs.copyFile(path.join(project, 'package.json'), path.join(temp, 'package.json')),
      fs.copyFile(path.join(project, 'README.md'), path.join(temp, 'README.md')),
      fs.copyFile(path.join(root, 'LICENSE'), path.join(temp, 'LICENSE.txt')),
    ]);
    const dependencies = ['ws'];
    if (example === 'sds-viewer') {
      dependencies.push('yaml', '@vscode/codicons');
      await Promise.all([
        fs.cp(path.join(project, 'media/sds.svg'), path.join(temp, 'media/sds.svg')),
        ...[
          'examples/gyroscope/Gyroscope.0.sds',
          'examples/gyroscope/Gyroscope.sds.yml',
          'examples/gyroscope/gyroscope.sdsio.yml',
          'examples/gyroscope/angular-speed.ts',
          'examples/gyroscope/generate.py',
          'packages/viewer-ui/custom-view.d.ts',
        ].map(file => fs.cp(path.join(root, file), path.join(temp, file))),
      ]);
    }
    const notices = [];
    for (const dep of dependencies) {
      const dir = path.dirname(require.resolve(dep + '/package.json'));
      const licenses = (await fs.readdir(dir)).filter((name) => /^(licen[sc]e|notice)(\.|$|-)/i.test(name));
      for (const name of licenses)
        notices.push(dep + ' — ' + name + '\n\n' + (await fs.readFile(path.join(dir, name), 'utf8')));
    }
    await fs.writeFile(path.join(temp, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n\n'));
    const output = path.join(artifacts, manifest.name + '-' + manifest.version + '.vsix');
    await createVSIX({ cwd: temp, packagePath: output, dependencies: false });
    console.log(output);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

main(process.argv[2]).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
