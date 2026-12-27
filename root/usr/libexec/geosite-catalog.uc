// Run in the private RAM directory created by the init script.
// GitHub contributes identifiers only. Routing URLs are built in LuCI.
import * as fs from 'fs';
const v2 = 'v2fly/domain-list-community';
const sg = 'SagerNet/sing-geosite';
const mc = 'MetaCubeX/meta-rules-dat';
let stage = 'V2Fly';

function store(name, value) {
    let body = sprintf('%J', value);
    if (length(body) > 220000 || fs.writefile('pending.json', body) !== length(body) ||
        !fs.rename('pending.json', name))
        die('RAM cache');
}

function tree(repo, ref) {
    let url = 'https://api.github.com/repos/' + repo + '/git/trees/' + ref;
    fs.unlink('tree.json');
    let rc = system(['wget', '-q', '-T', '25', '-U', 'GeoSiteStudio-OpenWrt/2.4',
                     '-O', 'tree.json', url], 35000);
    if (rc !== 0) die('download');
    let data = json(fs.readfile('tree.json'));
    fs.unlink('tree.json');
    if (data.truncated !== false || type(data.tree) != 'array') die('incomplete tree');
    return data.tree;
}

function subtree(repo, items, name) {
    for (let item in items)
        if (item.type == 'tree' && item.path == name && match(item.sha, /^[a-f0-9]{40}([a-f0-9]{24})?$/))
            return tree(repo, item.sha);
    die('directory missing');
}

function valid(id) {
    return length(id) <= 160 && match(id, /^[a-zA-Z0-9_!+.-]+(@[a-zA-Z0-9_!+.-]+)?$/) &&
        id != '.' && id != '..' && id != '__proto__' && id != 'constructor' && id != 'prototype';
}

let catalog = {};
function addProvider(items, bit, prefix) {
    let count = 0;
    for (let item in items) {
        let path = item.path;
        if (item.type != 'blob' || substr(path, 0, length(prefix)) != prefix || substr(path, -4) != '.srs') continue;
        let id = substr(path, length(prefix), length(path) - length(prefix) - 4);
        if (!valid(id) || !(split(id, '@')[0] in catalog)) continue;
        catalog[id] = (catalog[id] || 0) | bit;
        count++;
    }
    if (count < 500 || !(catalog.google & bit) || !(catalog.youtube & bit)) die('missing service index');
}

let previous = {};
try { previous = json(fs.readfile('status.json')) || {}; } catch (e) {}
try {
    let raw = subtree(v2, tree(v2, 'master'), 'data');
    for (let item in raw)
        if (item.type == 'blob' && valid(item.path)) catalog[item.path] = 0;
    if (length(keys(catalog)) < 1000) die('incomplete source');
    stage = 'SagerNet';
    addProvider(tree(sg, 'rule-set'), 1, 'geosite-');
    stage = 'MetaCubeX';
    let geo = subtree(mc, tree(mc, 'sing'), 'geo');
    addProvider(subtree(mc, geo, 'geosite'), 2, '');
    stage = 'cache';
    let checked = time();
    store('catalog.json', { checked, catalog });
    store('status.json', { checked, attempt:checked, retry:1800 });
} catch (err) {
    fs.unlink('tree.json');
    fs.unlink('pending.json');
    store('status.json', { checked:previous.checked || 0, attempt:time(), error:stage, retry:600 });
    warn('GeoSite Studio: ' + stage + ' sync failed, keeping last index.\n');
    exit(1);
}
