import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const script = fileURLToPath(new URL('./publish-phase1-data.sh',import.meta.url));
const data = 'preview/phase1/data/';
const status = data + 'status.json';
const analysis = data + 'pregame-analysis/game.json';
const generator = 'preview/phase1/scripts/generator.mjs';
const git = (cwd,...args) => execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();

function put(cwd,file,contents) {
  mkdirSync(dirname(join(cwd,file)),{recursive:true});
  writeFileSync(join(cwd,file),contents + '\n');
}

function setup(t) {
  const root = mkdtempSync(join(tmpdir(),'phase1-publish-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const remote = join(root,'remote.git');
  const upstream = join(root,'upstream');
  const runner = join(root,'runner');
  git(root,'init','--bare','--initial-branch=main',remote);
  git(root,'init','--initial-branch=main',upstream);
  git(upstream,'config','user.name','Test');
  git(upstream,'config','user.email','test@example.invalid');
  put(upstream,generator,'generator v1');
  put(upstream,status,'{"status":"base"}');
  put(upstream,analysis,'{"market":"base"}');
  git(upstream,'add','.');
  git(upstream,'commit','-m','initial');
  git(upstream,'remote','add','origin',remote);
  git(upstream,'push','origin','main');
  git(root,'clone','--depth','1','file://' + remote,runner);
  const dispatchLog = join(root,'dispatch');
  writeFileSync(join(root,'gh'),'#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$DISPATCH_LOG"\n',{mode:0o755});
  writeFileSync(dispatchLog,'');
  return {
    runner,upstream,remote,
    advance(change) {
      for (const [file,contents] of Object.entries(change)) put(upstream,file,contents);
      git(upstream,'add','.');
      git(upstream,'commit','-m','concurrent upstream change');
      git(upstream,'push','origin','main');
      return git(upstream,'rev-parse','HEAD');
    },
    publish(cwd = runner, env = {}) {
      return spawnSync('bash',[script],{cwd,encoding:'utf8',env:{...process.env,
        COMMIT_PLAN:'full', PATH:root + ':' + process.env.PATH, DISPATCH_LOG:dispatchLog,...env}});
    },
    dispatches:() => readFileSync(dispatchLog,'utf8').trim().split('\n').filter(Boolean),
  };
}

test('純生成資料發生衝突時中止 rebase，排程在最新 main 重跑並發布新產出',t => {
  const repo = setup(t);
  put(repo.runner,analysis,'{"market":"stale run"}');
  const latest = repo.advance({[analysis]:'{"market":"new upstream"}'});
  const attempted = repo.publish(repo.runner,{RETRY_SCHEDULED:'true', INTEGRITY_FORCE:'true', CORNERS_BACKFILL:'true'});
  assert.equal(attempted.status,0,attempted.stderr);
  assert.equal(git(repo.remote,'rev-parse','main'),latest);
  assert.equal(git(repo.runner,'status','--porcelain'),'');
  assert.deepEqual(repo.dispatches(),[
    'workflow run preview-phase1-data.yml --ref main -f retry_count=1 -f retry_scheduled=true -f integrity=true -f corners_backfill=true',
  ]);

  const fresh = join(dirname(repo.runner),'fresh');
  git(dirname(repo.runner),'clone','--depth','1','file://' + repo.remote,fresh);
  assert.equal(readFileSync(join(fresh,analysis),'utf8'),'{"market":"new upstream"}\n');
  put(fresh,analysis,'{"market":"regenerated from latest main"}');
  const published = repo.publish(fresh,{RETRY_COUNT:'1'});
  assert.equal(published.status,0,published.stderr);
  assert.equal(git(repo.remote,'rev-parse','main^'),latest);
  assert.equal(git(repo.remote,'show','main:' + analysis),'{"market":"regenerated from latest main"}');
  assert.equal(repo.dispatches().at(-1),'workflow run site-pages.yml --ref main');
});

test('生成器程式已更新時，即使資料可乾淨 rebase 也以最新程式重跑',t => {
  const repo = setup(t);
  put(repo.runner,analysis,'{"market":"generated with v1"}');
  const latest = repo.advance({[generator]:'generator v2'});
  const result = repo.publish(repo.runner,{RETRY_COUNT:'1'});
  assert.equal(result.status,0,result.stderr);
  assert.equal(git(repo.remote,'rev-parse','main'),latest);
  assert.equal(git(repo.remote,'show','main:' + generator),'generator v2');
  assert.match(repo.dispatches()[0],/retry_count=2/);
});

test('status 衝突維持本輪狀態，心跳只提交 status',t => {
  const repo = setup(t);
  put(repo.runner,status,'{"status":"this run"}');
  put(repo.runner,analysis,'{"market":"uncommitted"}');
  const latest = repo.advance({[status]:'{"status":"upstream"}',[generator]:'generator v2'});
  const result = repo.publish(repo.runner,{COMMIT_PLAN:'heartbeat'});
  assert.equal(result.status,0,result.stderr);
  assert.equal(git(repo.remote,'rev-parse','main^'),latest);
  assert.equal(git(repo.remote,'show','main:' + status),'{"status":"this run"}');
  assert.equal(git(repo.remote,'show','main:' + analysis),'{"market":"base"}');
  assert.equal(git(repo.remote,'show','main:' + generator),'generator v2');
  assert.deepEqual(repo.dispatches(),['workflow run site-pages.yml --ref main']);
});

test('到達重跑上限時保留遠端資料並回報失敗',t => {
  const repo = setup(t);
  put(repo.runner,analysis,'{"market":"stale run"}');
  const latest = repo.advance({[analysis]:'{"market":"new upstream"}'});
  const result = repo.publish(repo.runner,{RETRY_COUNT:'2'});
  assert.equal(result.status,1,result.stderr);
  assert.match(result.stdout,/重跑已達上限/);
  assert.equal(git(repo.remote,'rev-parse','main'),latest);
  assert.deepEqual(repo.dispatches(),[]);
});

test('無衝突的獨立資料更新可正常 rebase 與發布',t => {
  const repo = setup(t);
  put(repo.runner,analysis,'{"market":"this run"}');
  const latest = repo.advance({[status]:'{"status":"upstream"}'});
  const result = repo.publish();
  assert.equal(result.status,0,result.stderr);
  assert.equal(git(repo.remote,'rev-parse','main^'),latest);
  assert.equal(git(repo.remote,'show','main:' + status),'{"status":"upstream"}');
  assert.equal(git(repo.remote,'show','main:' + analysis),'{"market":"this run"}');
  assert.deepEqual(repo.dispatches(),['workflow run site-pages.yml --ref main']);
});
