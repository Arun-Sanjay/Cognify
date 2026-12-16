// skill_forecast_get: the knowledge tracing model's second opinion on one
// skill (knowledgeTracing/skillForecast.ts). Read-only, and no forecast is a
// normal answer, not an error.

import { forecastSkill } from "../knowledgeTracing/skillForecast.js";
import type { LearningCommandContext } from "./learningCommands.js";
import { LearningCommandError, type SkillForecastGetCommand, type SkillForecastGetReply } from "./learningProtocol.js";

export function handleSkillForecastGet(command: SkillForecastGetCommand, { runtime }: LearningCommandContext): SkillForecastGetReply {
  const student = runtime.requireStudent();
  const graph = runtime.requireGraph();
  if (!graph.skill(command.skillId)) throw new LearningCommandError("not-found", "That skill isn't in the maths map.");
  const model = runtime.knowledgeTracingModel();
  if (!model) return { forecast: null, gap: "no-model" };
  const result = forecastSkill(model, {
    skillId: command.skillId,
    itemIds: graph.gradableItemsForSkill(command.skillId).map((item) => item.id),
    evidence: runtime.store.listEvidence(student.studentId),
  });
  if (result.kind !== "forecast") return { forecast: null, gap: result.kind };
  const { probability, isConfident, answersUsed } = result;
  return { forecast: { skillId: command.skillId, probability, isConfident, answersUsed, trainedOn: model.file.trainedOn }, gap: null };
}
