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
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { parse, parseDocument } = require('yaml');

const projectPattern = /(?:^|\.)sdsio\.ya?ml$/i;
const recordingPattern = /\.sds$/i;
const component = (value) =>
  typeof value === 'string' &&
  value.length > 0 &&
  !/[\x00-\x1f/\\]/.test(value) &&
  value !== '.' &&
  value !== '..';
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function filesAt(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() || e.isSymbolicLink())
    .map((e) => e.name)
    .sort();
}

async function readProject(file) {
  const config = parse(await fs.readFile(file, 'utf8'))?.sdsio;
  if (!config || !Array.isArray(config.streams)) throw Error('Expected sdsio.streams in ' + file);
  const streams = config.streams;
  if (
    streams.some((s) => !component(s?.name)) ||
    new Set(streams.map((s) => s.name)).size !== streams.length
  ) {
    throw Error('Stream names must be unique filename components in ' + file);
  }
  const root = path.dirname(file);
  const workdir = path.resolve(root, config.workdir || '.');
  const directories = new Set([workdir]);
  for (const step of config.play || [])
    if (typeof step.recdir === 'string') directories.add(path.resolve(workdir, step.recdir));
  return {
    file,
    streams,
    workdir,
    directories: [...directories],
    metadir: path.resolve(root, config.metadir || config.workdir || '.'),
  };
}

function identify(filename, names) {
  if (!recordingPattern.test(filename)) return;
  const stem = filename.slice(0, -4);
  const candidates = names.filter((n) => stem.startsWith(n + '.') && stem.length > n.length + 1);
  if (candidates.length > 1) throw Error('Ambiguous SDS stream name in ' + filename);
  if (!candidates.length) return;
  const name = candidates[0];
  const suffix = stem.slice(name.length + 1);
  const playback = suffix.length > 2 && suffix.endsWith('.p');
  return { name, label: playback ? suffix.slice(0, -2) : suffix, playback };
}

async function enumerate(project) {
  const sets = [];
  let inputs;
  for (const directory of project.directories) {
    let names;
    try {
      names = await filesAt(directory);
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      throw err;
    }
    const labels = new Map();
    for (const filename of names) {
      const item = identify(
        filename,
        project.streams.map((s) => s.name),
      );
      if (!item) continue;
      if (!labels.has(item.label)) labels.set(item.label, new Map());
      const streams = labels.get(item.label);
      if (!streams.has(item.name)) streams.set(item.name, {});
      streams.get(item.name)[item.playback ? 'playback' : 'recording'] = path.join(directory, filename);
    }
    for (const [label, streams] of labels) {
      // A playback step can put generated .p.sds files in recdir while its inputs stay in workdir.
      if (directory !== project.workdir) {
        const recorded = inputs?.get(label);
        for (const [name, pair] of recorded || []) {
          if (pair.recording && !streams.has(name)) streams.set(name, { recording: pair.recording });
        }
      }
      const both = [...streams.values()].some((s) => s.recording && s.playback);
      for (const variant of both ? ['recording', 'playback'] : ['available']) {
        const files = [...streams.values()].map((s) => s[variant] || s.recording || s.playback);
        sets.push({ label, directory, variant, files });
      }
    }
    if (directory === project.workdir) inputs = labels;
  }
  return sets;
}

async function listRecordings(file) {
  return enumerate(await readProject(path.resolve(file)));
}

async function findProject(file) {
  const sourceDir = path.dirname(file);
  const localBoundaries = [os.homedir(), os.tmpdir(), '/tmp', '/private/tmp'].map((d) => path.resolve(d));
  const boundaries = new Set([
    ...localBoundaries,
    ...(await Promise.all(localBoundaries.map((d) => fs.realpath(d).catch(() => d)))),
  ]);
  for (
    let directory = sourceDir;
    directory !== path.dirname(directory);
    directory = path.dirname(directory)
  ) {
    const projects = [];
    const entries = await filesAt(directory);
    for (const name of entries.filter((n) => projectPattern.test(n))) {
      let project;
      try {
        project = await readProject(path.join(directory, name));
      } catch {
        continue;
      }
      if (
        project.directories.includes(sourceDir) &&
        identify(
          path.basename(file),
          project.streams.map((s) => s.name),
        )
      )
        projects.push(project);
    }
    if (projects.length > 1)
      throw Error('Multiple SDS projects own this recording. Open the intended .sdsio.yml.');
    if (projects.length) return projects[0];
    if (boundaries.has(directory) || boundaries.has(path.dirname(directory))) break;
    try {
      await fs.stat(path.join(directory, '.git'));
      break;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
}

async function resolveInput(input) {
  const options = typeof input === 'string' ? { path: input } : input;
  if (!options?.path) throw Error('Select an SDS recording or project file.');
  const selected = path.resolve(options.path);
  const isProject = projectPattern.test(path.basename(selected));
  if (!isProject && !recordingPattern.test(selected))
    throw Error('Expected a .sds file or .sdsio.yml project.');
  const project =
    isProject || options.projectPath
      ? await readProject(path.resolve(options.projectPath || selected))
      : await findProject(selected);
  let files, directory, metadir, label, streams, reloadInput;
  if (project) {
    const sets = await enumerate(project);
    const chosen = options.files?.map((f) => path.resolve(f));
    let matches = sets.filter(
      (s) =>
        (options.label == null || s.label === String(options.label)) &&
        (!options.directory || options.directory === s.directory) &&
        (!options.variant || s.variant === 'available' || s.variant === options.variant) &&
        (isProject || s.files.includes(selected)) &&
        (!chosen || chosen.every((f) => s.files.includes(f))),
    );
    if (!isProject && matches.length > 1) {
      const local = matches.filter((s) => s.directory === path.dirname(selected));
      if (local.length) matches = local;
      const preferred = matches.filter(
        (s) => s.variant === (selected.endsWith('.p.sds') ? 'playback' : 'recording'),
      );
      if (preferred.length) matches = preferred;
    }
    if (matches.length !== 1)
      throw Error(
        matches.length
          ? 'Choose one recording label and variant from this project.'
          : 'No matching recording set in this SDS project.',
      );
    ({ directory, label } = matches[0]);
    files = chosen || matches[0].files;
    reloadInput = {
      path: project.file,
      label,
      directory,
      variant: matches[0].variant === 'available' ? undefined : matches[0].variant,
    };
    if (chosen && chosen.length !== matches[0].files.length) reloadInput.files = chosen;
    metadir = project.metadir;
    streams = project.streams;
  } else {
    directory = metadir = path.dirname(selected);
    const metaNames = (await filesAt(directory))
      .filter((n) => /\.sds\.ya?ml$/i.test(n))
      .map((n) => n.replace(/\.sds\.ya?ml$/i, ''));
    const item = identify(path.basename(selected), metaNames);
    if (!item) throw Error('No matching .sds.yml metadata or owning project for ' + selected);
    streams = [{ name: item.name }];
    files = [selected];
    label = item.label;
  }
  const entries = await filesAt(metadir);
  const descriptors = streams.map((stream) => {
    const name = stream.name;
    const candidates = entries.filter((n) => n === name + '.sds.yml' || n === name + '.sds.yaml');
    const recording = files.find(
      (f) =>
        identify(
          path.basename(f),
          streams.map((s) => s.name),
        )?.name === name,
    );
    return {
      ...stream,
      recording,
      metadata: candidates.length === 1 ? path.join(metadir, candidates[0]) : undefined,
    };
  });
  return { project, label, directory, descriptors, reloadInput };
}

// Serialize read/modify/rename across extension hosts and backend workers.
async function updateProjectFile(file, edit) {
  const lock = file + '.sds-viewer.lock';
  let owner;
  for (let i = 0; i < 150; i++) {
    try {
      owner = await fs.open(lock, 'wx');
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      await sleep(20);
    }
  }
  if (!owner) throw Error('SDS project is busy: ' + path.basename(file));
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    let content, mode;
    try {
      content = await fs.readFile(file, 'utf8');
      mode = (await fs.stat(file)).mode;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    const output = edit(content);
    await fs.writeFile(temporary, output, { flag: 'wx', mode });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
    await owner.close();
    await fs.unlink(lock);
  }
}

async function persistSelection(project, streamName, fieldName, visible) {
  if (!project) return false;
  await updateProjectFile(project.file, (content) => {
    const doc = parseDocument(content ?? '');
    if (doc.errors.length) throw doc.errors[0];
    const list = doc.getIn(['sdsio', 'streams'], true);
    const index = list?.items?.findIndex((node) => node.get('name') === streamName);
    if (!(index >= 0)) throw Error('Stream is absent from the current project: ' + streamName);
    const key = ['sdsio', 'streams', index, fieldName == null ? 'display' : 'hide-values'];
    if (fieldName == null) {
      if (visible) doc.deleteIn(key);
      else doc.setIn(key, 'hide');
    } else {
      const old = doc.getIn(key, true)?.toJSON() || [];
      if (!Array.isArray(old)) throw Error('Invalid hide-values for ' + streamName);
      const names = new Set(old);
      if (visible) names.delete(fieldName);
      else names.add(fieldName);
      if (names.size) doc.setIn(key, [...names]);
      else doc.deleteIn(key);
    }
    return doc.toString();
  });
  return true;
}

module.exports = { listRecordings, resolveInput, persistSelection, readProject, updateProjectFile };
