import { timeNow } from "../../shared/clock.js";
import { dateOrNull, textOf } from "../../shared/unknownValues.js";
import { createSimulatedOutages, type OutageKind } from "./simulatedOutages.js";
import type { CommandSimulation, SimulatedRun } from "./commandSimulation.js";
import { pressableComponents, type RecordedMessage } from "./simulatedDiscordApi.js";
import type { ModerationCase } from "../../features/moderation/moderationCaseRepository.js";
import { resolveChannel, resolveUser } from "./optionValues.js";
import { seededRandom } from "./randomCommandsRun.js";
import { SIMULATED_IDS, simulatedMember, type SimulatedMember } from "./simulatedGuild.js";
import { itemAt } from "../itemAt.js";
import { describeValue } from "../../shared/plainValues.js";

type Sanction = "timeout" | "mute" | "kick" | "ban" | "warn";
type Button = { component: Record<string, unknown>; shownIn: RecordedMessage };

interface ExpectedCase {
  sanction: Sanction;
  until: number | null;
  contest: Button | null;
  decide: readonly Button[];
  status: "none" | "pending" | "decided";
}

interface ExpectedMember {
  member: SimulatedMember;
  silenced: ExpectedCase | null;
  banned: ExpectedCase | null;
  warnings: (ExpectedCase | null)[];
  cases: ExpectedCase[];
}

type SanctionState = Pick<ExpectedMember, "silenced" | "banned" | "warnings">;

interface RandomSanctionsPlan {
  seed: number;
  actions: number;
  trouble: "none" | "outages" | "stops";
  plannedUnbans: (userId: string) => Promise<number>;
  casesOf: (userId: string) => Promise<readonly ModerationCase[]>;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const UNCERTAIN_MS = 5 * MINUTE_MS;
const DURATIONS = { "30m": 30 * MINUTE_MS, "3h": 3 * HOUR_MS, "2d": 48 * HOUR_MS } as const;
const PASSED = [10 * MINUTE_MS, 50 * MINUTE_MS, 4 * HOUR_MS, 30 * HOUR_MS] as const;
const OUTAGE_SHARE = 0.4;
const OUTAGES: readonly OutageKind[] = ["baza de date", "erori Discord", "limitari Discord"];
const LATE_OUTAGE_REPORT = "baza de date simulata nu raspunde";
const HISTORY_SHOWN = 25;
const RECENT = 2;
const OLD_SHARE = 0.25;
const STOP_SHARE = 0.5;
const CHANGES_BEFORE_STOP = 14;
const MEMBERS = {
  none: { "900000000000000050": "ana", "900000000000000060": "barbu" },
  outages: { "900000000000000070": "carmen", "900000000000000080": "dan" },
  stops: { "900000000000000110": "elena", "900000000000000120": "florin" }
} as const;

export async function runRandomSanctions(simulation: CommandSimulation, { seed, actions, trouble, plannedUnbans, casesOf }: RandomSanctionsPlan): Promise<string[]> {
  const random = seededRandom(seed);
  const pick = <Item>(items: readonly Item[]): Item => itemAt(items, Math.floor(random() * items.length));
  const recent = <Item>(items: readonly Item[]): readonly Item[] => random() < OLD_SHARE ? items : items.slice(-RECENT);
  const { guild, structure } = simulation;
  const history: string[] = [];
  const problems: string[] = [];
  const outages = trouble === "none" ? null : createSimulatedOutages(random, simulation.failRequests);
  let outage: OutageKind | null = null;
  let failed = false;
  let unfinished: { expected: ExpectedMember; attempted: Partial<SanctionState> } | null = null;
  let banLimit = 0;
  const members = Object.entries(MEMBERS[trouble]).map(([id, name]): ExpectedMember => {
    const member = simulatedMember(id, name, "0");
    guild.members.push(member);
    structure.announceMember(member);
    return { member, silenced: null, banned: null, warnings: [], cases: [] };
  });

  const isPresent = ({ member }: ExpectedMember): boolean => guild.members.includes(member);
  const isBanned = ({ member }: ExpectedMember): boolean => simulation.bannedUsers().includes(member.user.id);
  const warningsListed = (list: SimulatedRun, { member }: ExpectedMember): number =>
    Number(/(\d+) warn/.exec(list.texts.join("\n").split("\n").find(text => text.includes(member.user.id)) ?? "")?.[1] ?? 0);
  const expired = (sanction: ExpectedCase | null): boolean => sanction?.until != null && sanction.until <= timeNow();
  const uncertain = (sanction: ExpectedCase | null): boolean => sanction?.until != null && Math.abs(sanction.until - timeNow()) < UNCERTAIN_MS;

  function forgetExpired(): void {
    for (const expected of members) if (expired(expected.silenced)) expected.silenced = null;
  }

  function complain(problem: string): void {
    problems.push(`${problem}\n  dupa: ${history.slice(-HISTORY_SHOWN).join(" | ")}`);
  }

  function inspect(action: string, result: SimulatedRun): void {
    failed = result.failure !== null;
    const tolerated = outage ? [] : [...result.logged.filter(line => !line.includes(LATE_OUTAGE_REPORT)), ...(result.failure ? [`esec: ${result.failure}`] : [])];
    for (const problem of [...result.problems, ...tolerated]) complain(`${action}: ${problem}`);
  }

  async function run(path: string, expected: ExpectedMember | null, values: Record<string, string | number> = {}): Promise<SimulatedRun> {
    const command = simulation.commands.find(candidate => candidate.path === path);
    if (!command) throw new Error(`Comanda ${path} lipseste.`);
    const result = await simulation.run(command, (option, resolved) => {
      if (option.name === "utilizator" && expected) {
        const id = expected.member.user.id;
        resolveUser(guild, resolved, id);
        if (isPresent(expected)) return id;
        resolved.members = {};
        resolved.users = { [id]: expected.member.user };
        return id;
      }
      return option.name === "canal" && values.canal ? resolveChannel(guild, resolved, String(values.canal)) : values[option.name];
    });
    await simulation.protections?.settled();
    inspect(`/${path}`, result);
    return result;
  }

  function expectRefusal(path: string, result: SimulatedRun, refused: boolean): void {
    if (failed) return;
    if (Boolean(result.refusal) !== refused) complain(`/${path} ${refused ? "trebuia refuzata" : "a fost refuzata"}: ${result.texts.join(" / ").slice(0, 200)}`);
  }

  function announced(result: SimulatedRun, sanction: Sanction, until: number | null, expected: ExpectedMember): ExpectedCase {
    const contest = pressableComponents(result.activity).findLast(({ component }) => textOf(component.custom_id).includes(":open:"));
    if (!contest && !outage) complain(`membrul nu a primit butonul de contestatie pentru ${sanction}`);
    const created: ExpectedCase = { sanction, until, contest: contest ?? null, decide: [], status: "none" };
    if (contest && !failed) expected.cases.push(created);
    return created;
  }

  function apply(expected: ExpectedMember, { silenced, banned, warnings }: Partial<SanctionState>): void {
    if (silenced !== undefined) expected.silenced = silenced;
    if (banned !== undefined) expected.banned = banned;
    if (warnings) expected.warnings = warnings;
  }

  function change(expected: ExpectedMember, next: Partial<SanctionState>): void {
    if (failed) unfinished = { expected, attempted: next };
    else apply(expected, next);
  }

  function silencedUntil({ member }: ExpectedMember): number {
    const until = dateOrNull(member.communication_disabled_until)?.getTime() ?? 0;
    return until > timeNow() ? until : 0;
  }

  async function silencedKind({ member }: ExpectedMember): Promise<Sanction | null> {
    for (const kind of ["timeout", "mute"] as const) {
      if ((await run(`${kind} list`, null)).texts.some(text => text.includes(member.user.id))) return kind;
    }
    return null;
  }

  async function settleUnfinished(): Promise<void> {
    if (!unfinished) return;
    const { expected, attempted } = unfinished;
    unfinished = null;
    if (attempted.silenced !== undefined) {
      const until = silencedUntil(expected);
      const kind = await silencedKind(expected);
      const matching = [expected.silenced, attempted.silenced]
        .find(state => (state?.sanction ?? null) === kind && Math.abs(until - (state?.until ?? 0)) < UNCERTAIN_MS);
      if (matching === undefined) complain(`dupa esec, Discord tacut pana ${until} si lista ${describeValue(kind)} nu sunt nici starea veche, nici cea noua`);
      else expected.silenced = matching;
    }
    if (attempted.banned !== undefined && isBanned(expected) === (attempted.banned !== null) && isBanned(expected) !== (expected.banned !== null)) {
      expected.banned = attempted.banned;
      if (attempted.banned?.until != null && await plannedUnbans(expected.member.user.id) === 0) complain("banul temporar a ramas fara ridicare programata");
    }
    if (attempted.warnings && warningsListed(await run("warn list", null), expected) === attempted.warnings.length) expected.warnings = attempted.warnings;
  }

  async function adoptState(expected: ExpectedMember, startedAt: number): Promise<void> {
    const id = expected.member.user.id;
    const cases = await casesOf(id);
    const started = cases.filter(({ appliedAt }) => appliedAt.getTime() >= startedAt);
    const adopted = (sanction: Sanction, until: number | null): ExpectedCase => ({ sanction, until, contest: null, decide: [], status: "none" });
    const until = silencedUntil(expected);
    const kind = await silencedKind(expected);
    const endsSoon = Math.abs(until - timeNow()) < UNCERTAIN_MS;
    if (isPresent(expected) && !endsSoon && (until > 0) !== (kind !== null)) complain(`${id}: dupa oprire Discord tacut pana ${until}, in lista ${kind ?? "nicaieri"}`);
    if (isPresent(expected) && !endsSoon && until > 0) {
      const own = cases.filter(({ sanction, expiresAt }) => sanction === kind && Math.abs((expiresAt?.getTime() ?? 0) - until) < UNCERTAIN_MS);
      if (own.length === 0) complain(`${id}: ${kind ?? "timeout"} fara anunt si fara contestatie dupa oprire`);
      if (own.length > 0 && own.every(({ appealStatus }) => appealStatus === "accepted")) complain(`${id}: contestatia acceptata nu a ridicat ${kind ?? "timeout"}`);
    }
    expected.silenced = kind ? adopted(kind, until || (expected.silenced?.until ?? null)) : null;

    const banned = isBanned(expected);
    const newestBan = cases.find(({ sanction }) => sanction === "ban");
    if (banned && newestBan?.appealStatus === "accepted") complain(`${id}: contestatia acceptata nu a ridicat banul`);
    if (!banned && started.some(({ sanction }) => sanction === "ban")) complain(`${id}: ban inregistrat, dar neaplicat`);
    if (isPresent(expected) && started.some(({ sanction }) => sanction === "kick")) complain(`${id}: kick inregistrat, dar neaplicat`);
    expected.banned = banned ? adopted("ban", newestBan?.liftAt?.getTime() ?? null) : null;

    const warnings = warningsListed(await run("warn list", null), expected);
    if (Math.abs(warnings - expected.warnings.length) > 1) complain(`${id}: ${warnings} avertismente dupa oprire, inainte ${expected.warnings.length}`);
    if (warnings > expected.warnings.length && !started.some(({ sanction }) => sanction === "warn" || sanction === "ban")) complain(`${id}: avertisment pastrat fara ca membrul sa fie anuntat`);
    expected.warnings = Array.from({ length: warnings }, () => null);
    expected.cases = [];
  }

  async function silence(expected: ExpectedMember): Promise<void> {
    const kind = pick(["timeout", "mute"] as const);
    const durata = pick(["30m", "3h", "2d"] as const);
    const until = timeNow() + DURATIONS[durata];
    const result = await run(`${kind} add`, expected, { durata, motiv: "proba" });
    expectRefusal(`${kind} add`, result, !isPresent(expected));
    if (isPresent(expected)) change(expected, { silenced: announced(result, kind, until, expected) });
  }

  async function unsilence(expected: ExpectedMember): Promise<void> {
    const kind = pick(["timeout", "mute"] as const);
    if (uncertain(expected.silenced)) return;
    const result = await run(`${kind} remove`, expected);
    expectRefusal(`${kind} remove`, result, !isPresent(expected) || (expected.silenced !== null && expected.silenced.sanction !== kind));
    if (isPresent(expected) && expected.silenced?.sanction === kind) change(expected, { silenced: null });
  }

  async function warn(expected: ExpectedMember): Promise<void> {
    const present = isPresent(expected);
    const result = await run("warn add", expected, { motiv: "proba", canal: SIMULATED_IDS.channel });
    expectRefusal("warn add", result, !present);
    if (!present) return;
    const overLimit = banLimit > 0 && expected.warnings.length + 1 >= banLimit;
    const banned = overLimit && (!outage || isBanned(expected));
    const created = announced(result, banned ? "ban" : "warn", null, expected);
    change(expected, { warnings: [...expected.warnings, banned ? null : created], ...(banned ? { banned: created } : {}) });
  }

  async function unwarn(expected: ExpectedMember): Promise<void> {
    await run("warn remove", expected);
    change(expected, { warnings: expected.warnings.slice(0, -1) });
  }

  async function ban(expected: ExpectedMember): Promise<void> {
    const durata = pick([undefined, "3h", "2d"] as const);
    const until = durata ? timeNow() + DURATIONS[durata] : null;
    const result = await run("ban", expected, { motiv: pick(["proba", "altceva"]), ...(durata ? { durata } : {}) });
    expectRefusal("ban", result, false);
    change(expected, { banned: announced(result, "ban", until, expected) });
  }

  async function unban(expected: ExpectedMember): Promise<void> {
    if (uncertain(expected.banned)) return;
    await run("unban", expected);
    change(expected, { banned: null });
  }

  async function kick(expected: ExpectedMember): Promise<void> {
    const present = isPresent(expected);
    const result = await run("kick", expected, { motiv: "proba" });
    expectRefusal("kick", result, !present);
    if (present) announced(result, "kick", null, expected);
  }

  async function comeBack(expected: ExpectedMember): Promise<void> {
    if (isPresent(expected) || isBanned(expected)) return;
    guild.members.push(expected.member);
    structure.announceMember(expected.member);
    await simulation.protections?.settled();
  }

  async function contest(expected: ExpectedMember): Promise<void> {
    if (!expected.cases.length) return;
    const chosen = pick(recent(expected.cases));
    if (!chosen.contest) return;
    const result = await simulation.press(chosen.contest.component, chosen.contest.shownIn, { by: expected.member.user.id, privately: true });
    inspect("contestatie", result);
    const decide = pressableComponents(result.activity).filter(({ component }) => /:(?:accept|reject):/.test(textOf(component.custom_id)));
    if (!outage && (decide.length === 2) !== (chosen.status === "none")) complain(`contestatia (${chosen.status}) a ajuns la moderatori cu ${decide.length} butoane: ${result.texts.join(" / ").slice(0, 200)}`);
    if (outage && decide.length !== 2) chosen.contest = null;
    if (chosen.status !== "none" || decide.length !== 2) return;
    chosen.status = "pending";
    chosen.decide = decide;
  }

  async function decide(expected: ExpectedMember): Promise<void> {
    const open = expected.cases.filter(({ decide }) => decide.length === 2);
    if (!open.length || uncertain(expected.silenced) || uncertain(expected.banned)) return;
    const chosen = pick(recent(open));
    const accepted = random() < 0.7;
    const pressed = itemAt(chosen.decide, accepted ? 0 : 1);
    const press = (): Promise<SimulatedRun> => simulation.press(pressed.component, pressed.shownIn);
    let result = await press();
    inspect("decizie", result);
    const retried = failed;
    if (failed) {
      result = await calmly(press);
      inspect("decizie repetata", result);
    }
    await simulation.protections?.settled();
    const first = chosen.status === "pending";
    chosen.status = "decided";
    if (!first || !accepted) return;
    const warning = expected.warnings.indexOf(chosen);
    const active = expected.silenced === chosen || expected.banned === chosen || warning >= 0 || chosen.sanction === "kick";
    const saysInactive = result.texts.some(text => text.includes("nu mai era activa"));
    if (!retried && active === saysInactive) complain(`contestatia acceptata pentru ${chosen.sanction} ${active ? "activ" : "inactiv"} raspunde: ${result.texts.join(" / ").slice(0, 300)}`);
    if (expected.silenced === chosen) expected.silenced = null;
    if (expected.banned === chosen) expected.banned = null;
    if (warning >= 0) expected.warnings.splice(warning, 1);
  }

  async function calmly<Result>(work: () => Promise<Result>): Promise<Result> {
    const during = outage;
    outage = null;
    outages?.pause();
    try {
      return await work();
    } finally {
      outage = during;
    }
  }

  async function passTime(): Promise<void> {
    simulation.passTime(pick(PASSED));
    await simulation.sweepModeration();
    for (const line of simulation.logged) if (!line.includes(LATE_OUTAGE_REPORT)) complain(`curatenie: ${line}`);
    for (const expected of members) if (expired(expected.banned)) expected.banned = null;
  }

  async function changeLimit(): Promise<void> {
    banLimit = pick([2, 3, 5]);
    await run("warn ban-limit", null, { numar: banLimit });
    if (failed) await calmly(() => run("warn ban-limit", null, { numar: banLimit }));
  }

  async function compare(): Promise<void> {
    forgetExpired();
    const listed = { timeout: await run("timeout list", null), mute: await run("mute list", null), warn: await run("warn list", null) };
    for (const expected of members) {
      const id = expected.member.user.id;
      const until = silencedUntil(expected);
      if (!uncertain(expected.silenced)) {
        const active = until > 0;
        const awaitsReturn = !isPresent(expected);
        if (active !== (expected.silenced !== null) && !awaitsReturn) complain(`${id}: timeout Discord ${active ? "activ" : "inactiv"}, asteptat ${expected.silenced?.sanction ?? "niciunul"}`);
        if (active && expected.silenced?.until && Math.abs(until - expected.silenced.until) > UNCERTAIN_MS) complain(`${id}: timeout-ul Discord se termina la alta ora decat cea ceruta`);
        for (const kind of ["timeout", "mute"] as const) {
          const shown = listed[kind].texts.some(text => text.includes(id));
          if (shown !== (expected.silenced?.sanction === kind)) complain(`${id}: /${kind} list ${shown ? "il arata" : "nu il arata"}, asteptat ${expected.silenced?.sanction ?? "niciunul"}`);
        }
      }
      if (!uncertain(expected.banned)) {
        const active = isBanned(expected);
        if (active !== (expected.banned !== null)) complain(`${id}: ${active ? "banat" : "nebanat"}, asteptat invers`);
      }
      const count = warningsListed(listed.warn, expected);
      if (count !== expected.warnings.length) complain(`${id}: /warn list arata ${count}, asteptat ${expected.warnings.length}`);
    }
  }

  const perMember = { silence, unsilence, warn, unwarn, ban, unban, kick, comeBack, contest, decide } as const;
  const choices = ["silence", "silence", "unsilence", "warn", "warn", "unwarn", "ban", "unban", "kick", "comeBack", "comeBack", "comeBack", "contest", "contest", "contest", "decide", "decide", "time", "time", "limit"] as const;
  await changeLimit();
  for (let action = 0; action < actions && problems.length === 0; action += 1) {
    forgetExpired();
    const chosen = pick(choices);
    const index = Math.floor(random() * members.length);
    history.push(chosen === "time" || chosen === "limit" ? chosen : `${chosen} ${index}`);
    const work = (): Promise<void> => chosen === "time" ? passTime() : chosen === "limit" ? changeLimit() : perMember[chosen](itemAt(members, index));
    failed = false;
    if (trouble === "stops" && chosen !== "comeBack" && random() < STOP_SHARE) {
      const changes = 1 + Math.floor(random() * CHANGES_BEFORE_STOP);
      history.push(`${history.pop() ?? ""} (oprit dupa ${changes} schimbari)`);
      const startedAt = timeNow();
      if (await simulation.stopDuring(changes, work)) {
        simulation.startRecording();
        await simulation.sweepModeration();
        for (const line of simulation.logged) complain(`dupa oprire: ${line}`);
        for (const expected of members) await adoptState(expected, startedAt);
        if (chosen === "limit") await changeLimit();
      }
    } else if (trouble === "outages" && outages && chosen !== "comeBack" && chosen !== "time" && random() < OUTAGE_SHARE) {
      outage = pick(OUTAGES);
      history.push(`${history.pop() ?? ""} (${outage})`);
      await outages.during(outage, work);
      outage = null;
      await simulation.sweepModeration();
      await settleUnfinished();
    } else await work();
    await compare();
  }
  return problems;
}
