import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(
  new URL("../src/components/github-activity-chart.ts", import.meta.url),
  "utf8",
)
  .replace(/import[\s\S]*?from "[^"]+";\n/g, "")
  .replace("export class GithubActivityChart", "class GithubActivityChart");
const javascript = ts.transpileModule(source, {
  compilerOptions: {
    experimentalDecorators: true,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;

function createChart(fetchHistory) {
  const context = {
    LitElement: class {
      isConnected = true;
      connectedCallback() {}
      disconnectedCallback() {}
    },
    property: () => () => {},
    state: () => () => {},
    css: () => ({}),
    resolveActivityOptions: () => ({ range: "7d", metrics: ["commits"] }),
    activityRequestKey: () => "request",
    fetchActivityHistory: fetchHistory,
    historyLagsBehind: () => false,
    computeDailyActivity: () => [],
    mergeLiveStates: (history) => history,
    LiveStateTracker: class {
      observe() {}
      prune() {}
      entries() {
        return {};
      }
    },
    setTimeout,
    clearTimeout,
    Date,
    console: { error() {} },
  };
  vm.runInNewContext(
    `${javascript}\nglobalThis.Chart = GithubActivityChart;`,
    context,
  );
  const chart = new context.Chart();
  chart.hass = { states: {} };
  chart.sources = { commits: "sensor.latest_commit" };
  return chart;
}

test("retries a failed history request without a Home Assistant update", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let requests = 0;
  const chart = createChart(() => {
    requests += 1;
    return requests === 1
      ? Promise.reject(new Error("offline"))
      : Promise.resolve({});
  });
  chart._refresh();
  await new Promise(setImmediate);
  assert.equal(chart._loadState, "error");
  t.mock.timers.tick(30_000);
  await new Promise(setImmediate);
  assert.equal(requests, 2);
  assert.equal(chart._loadState, "ready");
});

test("accepts Home Assistant language codes containing underscores", () => {
  const chart = createChart(() => Promise.resolve({}));
  chart.hass.language = "de_CH";
  chart._days = [{}];
  assert.doesNotThrow(() => chart._formatDay(new Date(2026, 0, 1)));
  assert.doesNotThrow(() => chart._todayLabel());
  assert.doesNotThrow(() => chart._dayName({ date: new Date(2026, 0, 1) }, {}));
});

test("cancels retries when detached and retries when reattached", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let requests = 0;
  const chart = createChart(() => {
    requests += 1;
    return requests === 1
      ? Promise.reject(new Error("offline"))
      : Promise.resolve({});
  });
  chart._refresh();
  await new Promise(setImmediate);
  chart.isConnected = false;
  chart.disconnectedCallback();
  t.mock.timers.tick(30_000);
  assert.equal(requests, 1);
  chart.isConnected = true;
  chart.connectedCallback();
  await new Promise(setImmediate);
  assert.equal(requests, 2);
  assert.equal(chart._loadState, "ready");
  chart.disconnectedCallback();
});
