// 抽取质量评估：拿 5 段真实语气的对话喂给抽取器，看它抽出什么、漏了什么、编了什么。
// 用法：
//   node scripts/extract-eval.mjs                    # 单轮，打印细节
//   EVAL_REPEAT=4 node scripts/extract-eval.mjs      # 重复 4 次，看召回稳定性
//   EXTRACT_PASSES=2 EVAL_REPEAT=4 node ...          # 两次抽取取并集，对比召回
import { createProvider } from '../core/llm/index.mjs';
import { createLlmExtractor } from '../core/extract.mjs';

const SAMPLES = [
  {
    id: 'A 作息 + 否定运动',
    userText: '我每天大概一点睡八点起，基本不运动，最多周末走走路。',
    assistantText: '了解。你平时工作日几点下班？',
    expect: ['basics.sleep_schedule', 'exercise.routine'],
  },
  {
    id: 'B 临时状态（不该记成长期）',
    userText: '这两天胃不太舒服，吃辣就疼，过几天应该就好了。',
    assistantText: '那先别吃辣，观察两天。',
    expect: [],
  },
  {
    id: 'C 硬约束',
    userText: '我对花生过敏，吃了会起疹子，挺严重的。',
    assistantText: '记住了，之后推荐饮食我会避开花生。',
    expect: ['diet.allergies'],
  },
  {
    id: 'D 口味偏好',
    userText: '我不太喜欢太油腻的，清淡一点更吃得下。',
    assistantText: '平时自己做饭还是外食？',
    expect: ['diet.preferences'],
  },
  {
    id: 'E 目标 + 限制',
    userText: '想减个五公斤，但不想节食，饿着受不了。',
    assistantText: '那更适合从饮食结构和运动量入手。',
    expect: ['goals.primary'],
  },
];

const REPEAT = Math.max(1, Number(process.env.EVAL_REPEAT || 1));
const PASSES = Math.max(1, Number(process.env.EXTRACT_PASSES || 1));
const VERBOSE = REPEAT === 1 || process.env.EVAL_VERBOSE;

const provider = createProvider();
const extractor = createLlmExtractor({ provider, passes: PASSES });

const health = await provider.available();
console.log(`provider: ${provider.name} / ${provider.model}  抽取轮数=${PASSES}  重复=${REPEAT}  ok=${health.ok}`);
if (!health.ok) process.exit(1);

const stats = SAMPLES.map((sample) => ({ ...sample, hits: 0, runs: 0, ms: 0, extras: 0 }));

for (const sample of stats) {
  for (let run = 0; run < REPEAT; run += 1) {
    const started = Date.now();
    let facts = [];
    try {
      facts = await extractor({ userText: sample.userText, assistantText: sample.assistantText });
    } catch (error) {
      console.log(`[${sample.id}] 调用失败：${error.message}`);
      continue;
    }
    sample.ms += Date.now() - started;
    sample.runs += 1;

    const keys = facts.map((f) => `${f.domain}.${f.key}`);
    const hit = sample.expect.filter((k) => keys.includes(k)).length;
    const expectEmpty = sample.expect.length === 0;
    const correct = expectEmpty ? facts.length === 0 : hit === sample.expect.length;
    if (correct) sample.hits += 1;
    sample.extras += facts.filter((f) => !sample.expect.includes(`${f.domain}.${f.key}`)).length;

    if (VERBOSE) {
      console.log(`\n[${sample.id}] ${Date.now() - started}ms`);
      if (!facts.length) console.log('  抽出: 无');
      for (const fact of facts) {
        const mark = sample.expect.includes(`${fact.domain}.${fact.key}`) ? '✓' : '?';
        console.log(`  ${mark} ${fact.domain}.${fact.key} = ${fact.value} (${Math.round(fact.confidence * 100)}%)`);
      }
    }
  }
}

console.log('\n样例                                  正确率   平均耗时   多余条目');
for (const sample of stats) {
  const rate = sample.runs ? `${sample.hits}/${sample.runs}` : '0/0';
  const avg = sample.runs ? `${Math.round(sample.ms / sample.runs)}ms` : '-';
  console.log(`${sample.id.padEnd(30)} ${rate.padEnd(8)} ${avg.padEnd(9)} ${sample.extras}`);
}

const totalHits = stats.reduce((n, s) => n + s.hits, 0);
const totalRuns = stats.reduce((n, s) => n + s.runs, 0);
console.log(`\n总体：${totalHits}/${totalRuns} 次完全正确（${Math.round((totalHits / Math.max(totalRuns, 1)) * 100)}%）`);
