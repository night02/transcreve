'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const repo = 'night02/transcreve';
const gh = process.env.GH_PATH || 'C:\\Program Files\\GitHub CLI\\gh.exe';
const root = path.resolve(__dirname, '..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const tag = `v${version}`;

function ghJson(args) {
  return JSON.parse(execFileSync(gh, args, { encoding: 'utf8', cwd: root }));
}

function ghRun(args) {
  execFileSync(gh, args, { encoding: 'utf8', cwd: root, stdio: 'inherit' });
}

const releases = ghJson(['api', `repos/${repo}/releases`]);
const matches = releases.filter((release) => release.tag_name === tag);
if (matches.length === 0) {
  console.error(`Nenhum release encontrado para ${tag}. Rode npm run release primeiro.`);
  process.exit(1);
}

const complete = matches.find((release) => (
  release.assets.some((asset) => asset.name === 'latest.yml')
  && release.assets.some((asset) => /\.exe$/.test(asset.name))
));
if (!complete) {
  console.error(`O release ${tag} não contém latest.yml + .exe.`);
  process.exit(1);
}

for (const release of matches) {
  if (release.id !== complete.id) {
    ghRun(['api', '-X', 'DELETE', `repos/${repo}/releases/${release.id}`]);
  }
}

if (complete.draft) {
  ghRun(['api', '-X', 'PATCH', `repos/${repo}/releases/${complete.id}`, '-f', 'draft=false']);
}

const blockmap = path.join(root, 'dist', `Transcreve-Setup-${version}.exe.blockmap`);
if (fs.existsSync(blockmap)) {
  ghRun(['release', 'upload', tag, blockmap, '--repo', repo, '--clobber']);
}

const finalRelease = ghJson(['api', `repos/${repo}/releases/tags/${tag}`]);
console.log(`${finalRelease.html_url}`);
console.log(`assets: ${finalRelease.assets.map((asset) => asset.name).join(', ')}`);
