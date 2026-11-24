// routes_list: the three tracks (plan §8 feature 1), in build order, each
// with the routes the graph has for it and the questions that pick one.
//
// A route names its origin and destination frameworks (graph/src/routes.yaml),
// so the questions come from those: "Which diploma scheme did you study?"
// (the route's most recent origin framework: the diploma after school, the
// last board before the switch), "Where are you joining engineering?" (its
// destination), and the stage: "Which class are you joining?" / "Which
// semester are you joining?" / "Which class are you in?" (`stageChoice`). A
// question is asked only when the track's routes differ on it; each route
// says its own answer to every question, so the app narrows the list as the
// student answers.
//
// The stage is the class or semester the student is in or joins, never the
// destination bound itself: routes.yaml's destination bound is what the new
// classmates have ALREADY done (a class 11 joiner's destination is class 10,
// a semester 3 lateral entrant's is semesters 1-2), so board switches and
// lateral entry join the one after the bound's last class or semester. A
// catch-up route's destination is the class the student is in now
// (graph/sources/board-switch/routes-proposal.yaml), so that one is asked as is.
//
// Choice labels are worked out from the frameworks' own words: the board
// when the boards differ ("CBSE", "KSEAB"), otherwise the part of the name
// that differs ("C-20 curriculum", "C-25 curriculum").

import type { CompiledFramework, CompiledRoute, CompiledRouteScope } from "../graph/compileGraph.js";
import { placementScopeSkillIds } from "../learner/graphView.js";
import type {
  LearningFrameworkSummary,
  LearningRouteOption,
  LearningTrack,
  LearningTrackOption,
  RouteQuestion,
  RouteQuestionChoice,
  RoutesListReply,
} from "./learningProtocol.js";
import type { LearningGraph, LearningRuntime } from "./learningRuntime.js";

export const trackOrder: readonly LearningTrack[] = ["lateral", "board-switch", "catch-up"];

export const trackWords: Readonly<
  Record<LearningTrack, { title: string; summary: string; notYet: string; origin: string; destination: string; stage: string }>
> = Object.freeze({
  lateral: {
    title: "Diploma to engineering",
    summary: "You finished a diploma and are joining BE in the second year.",
    notYet: "The diploma route isn't in the maths map yet.",
    origin: "Which diploma scheme did you study?",
    destination: "Where are you joining engineering?",
    stage: "Which semester are you joining?",
  },
  "board-switch": {
    title: "Changing boards",
    summary: "You're moving from one school board to another.",
    notYet: "Coming after the diploma route.",
    origin: "Which board were you studying with?",
    destination: "Which board are you moving to?",
    stage: "Which class are you joining?",
  },
  "catch-up": {
    title: "Catching up",
    summary: "You want to fill gaps from earlier classes.",
    notYet: "Coming after changing boards.",
    origin: "Which board did you study with before?",
    destination: "Which board do you study with now?",
    stage: "Which class are you in?",
  },
});

export const routeQuestionIds = { origin: "origin", destination: "destination", stage: "stage" } as const;

/** Frameworks without bounds keep their plain ids (older graph.json files have no scopes). */
function originScopes(route: CompiledRoute): CompiledRouteScope[] {
  return route.originScopes?.length ? route.originScopes : route.origin.map((framework) => ({ framework }));
}

function destinationScopes(route: CompiledRoute): CompiledRouteScope[] {
  return route.destinationScopes?.length ? route.destinationScopes : route.destination.map((framework) => ({ framework }));
}

/** The framework the student last studied before the move (routes list it last). */
function primaryOrigin(route: CompiledRoute): CompiledRouteScope | undefined {
  return originScopes(route).at(-1);
}

function primaryDestination(route: CompiledRoute): CompiledRouteScope | undefined {
  return destinationScopes(route)[0];
}

/**
 * The stage question's choice for a route: the class (school) or semester
 * the student joins, one after the destination bound's last (board switch,
 * lateral entry), or for catch-up the class they're in, the bound itself
 * (see the header). Null for a destination without a bound.
 */
export function stageChoice(graph: LearningGraph, track: LearningTrack, scope: CompiledRouteScope | undefined): RouteQuestionChoice | null {
  if (!scope || scope.from === undefined) return null;
  const isSchool = graph.framework(scope.framework)?.level === "school";
  const lastDone = scope.to ?? scope.from;
  const stage = track === "catch-up" ? lastDone : lastDone + 1;
  return { choiceId: `${isSchool ? "class" : "semester"}-${stage}`, label: `${isSchool ? "Class" : "Semester"} ${stage}`, detail: null };
}

/** The number in a stage choice ("class-10" → 10), for putting the choices in order. */
function stageNumber(choice: RouteQuestionChoice): number {
  return Number(/(\d+)$/.exec(choice.choiceId)?.[1] ?? Number.POSITIVE_INFINITY);
}

function frameworkSummary(framework: CompiledFramework): LearningFrameworkSummary {
  return { frameworkId: framework.id, board: framework.board, name: framework.name, level: framework.level };
}

/** The words before any bracket or semicolon: "KSEAB (Karnataka …); textbooks by KTBS" → "KSEAB". */
function plainWords(text: string): string {
  return text
    .split(";")[0]
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .trim();
}

function capitalised(text: string): string {
  return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1);
}

/** Labels that tell the frameworks apart, in the frameworks' own words. */
function frameworkChoices(frameworkIds: readonly string[], graph: LearningGraph): RouteQuestionChoice[] {
  const frameworks = frameworkIds.map((id) => graph.framework(id) ?? { id, board: id, name: id });
  const boards = frameworks.map((framework) => plainWords(framework.board));
  if (new Set(boards).size === frameworks.length) {
    return frameworks.map((framework, index) => ({
      choiceId: framework.id,
      label: boards[index] || framework.id,
      detail: plainWords(framework.name).split(", ")[0] || null,
    }));
  }
  const clauses = frameworks.map((framework) => plainWords(framework.name).split(", "));
  const longest = Math.max(...clauses.map((parts) => parts.length));
  let differing = -1;
  for (let index = 0; index < longest && differing < 0; index += 1) {
    if (new Set(clauses.map((parts) => parts[index] ?? "")).size === frameworks.length) differing = index;
  }
  return frameworks.map((framework, index) => ({
    choiceId: framework.id,
    label: (differing >= 0 && clauses[index][differing] ? capitalised(clauses[index][differing]) : plainWords(framework.name)) || framework.id,
    detail: plainWords(framework.board) || null,
  }));
}

function routeAnswers(graph: LearningGraph, route: CompiledRoute): Record<string, string> {
  const answers: Record<string, string> = {};
  const origin = primaryOrigin(route);
  const destination = primaryDestination(route);
  if (origin) answers[routeQuestionIds.origin] = origin.framework;
  if (destination) answers[routeQuestionIds.destination] = destination.framework;
  const stage = stageChoice(graph, route.track, destination);
  if (stage) answers[routeQuestionIds.stage] = stage.choiceId;
  return answers;
}

/** The questions the track's routes differ on, in asking order. */
function trackQuestions(graph: LearningGraph, track: LearningTrack, routes: readonly CompiledRoute[]): RouteQuestion[] {
  const words = trackWords[track];
  const questions: RouteQuestion[] = [];
  const distinct = (values: (string | undefined)[]) => [...new Set(values.filter((value): value is string => value !== undefined))];
  const origins = distinct(routes.map((route) => primaryOrigin(route)?.framework));
  if (origins.length > 1) questions.push({ questionId: routeQuestionIds.origin, prompt: words.origin, choices: frameworkChoices(origins, graph) });
  const destinations = distinct(routes.map((route) => primaryDestination(route)?.framework));
  if (destinations.length > 1) {
    questions.push({ questionId: routeQuestionIds.destination, prompt: words.destination, choices: frameworkChoices(destinations, graph) });
  }
  const stages = new Map<string, RouteQuestionChoice>();
  for (const route of routes) {
    const stage = stageChoice(graph, track, primaryDestination(route));
    if (stage) stages.set(stage.choiceId, stage);
  }
  if (stages.size > 1) {
    const choices = [...stages.values()].sort((first, second) => stageNumber(first) - stageNumber(second));
    questions.push({ questionId: routeQuestionIds.stage, prompt: words.stage, choices });
  }
  return questions;
}

function routeOption(graph: LearningGraph, route: CompiledRoute): LearningRouteOption {
  const goals = graph.learnerView.route(route.id)?.goalSkillIds ?? [];
  const frameworks = (ids: readonly string[]) =>
    ids.map((id) => graph.framework(id)).filter((framework): framework is CompiledFramework => framework !== undefined).map(frameworkSummary);
  return {
    routeId: route.id,
    name: route.name,
    track: route.track,
    origin: frameworks(route.origin),
    destination: frameworks(route.destination),
    goalSkillCount: goals.length,
    scopeSkillCount: goals.length === 0 ? 0 : placementScopeSkillIds(graph.learnerView, goals).size,
    answers: routeAnswers(graph, route),
  };
}

export function routesListReply(runtime: LearningRuntime): RoutesListReply {
  const graph = runtime.graph;
  const ready = graph?.isReady() ?? false;
  const tracks = trackOrder.map((track): LearningTrackOption => {
    const words = trackWords[track];
    const routes = ready && graph ? graph.content.routes.filter((route) => route.track === track) : [];
    const available = routes.length > 0;
    return {
      track,
      title: words.title,
      summary: words.summary,
      available,
      unavailableReason: available ? null : ready ? words.notYet : (runtime.graphStatus.message ?? words.notYet),
      questions: available && graph ? trackQuestions(graph, track, routes) : [],
      routes: graph ? routes.map((route) => routeOption(graph, route)) : [],
    };
  });
  return { graph: runtime.graphStatus, tracks, currentRouteId: runtime.localStudent()?.routeId ?? null };
}
