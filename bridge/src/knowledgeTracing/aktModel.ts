// AKT (attentive knowledge tracing) in plain TypeScript: predicts whether a
// student will get a question right from the answers they've given so far.
//
// The architecture is kt_model/src/models/akt.py, with the item bias and
// history features; kt_model/src/export_app_model.py writes the weights as
// JSON. Only the forward pass is here, and only for the next question, so a
// prediction costs one attention row, not a matrix: a few milliseconds with no
// Python and no native library. knowledgeTracing.test.ts holds it to PyTorch's
// own outputs.

import fs from "node:fs";
import { normalCdf } from "../evaluation/distributions.js";

export const aktFormatVersion = 1;

export type AktModelFile = {
  formatVersion: number;
  name: string;
  /** "simulated students": shown with every forecast, because it's what the number is worth. */
  trainedOn: string;
  graphContentHash: string;
  width: number;
  heads: number;
  /** The longest sequence it was trained on, the predicted question included. */
  longestHistory: number;
  /** Divides the logit: calibration chosen on validation students. */
  temperature: number;
  /** Above this entropy (of the uncalibrated probability) the model counts as unsure: the least certain fifth of validation answers. */
  unsureAboveEntropy: number;
  skillIds: string[];
  itemIds: string[];
  tensors: Record<string, { shape: number[]; data: string }>;
};

export type TracedAnswer = { itemIndex: number; skillIndex: number; correct: boolean };
export type TracedQuestion = { itemIndex: number; skillIndex: number };

/** A student's history, prepared once for any number of questions. */
export type TracedHistory = {
  answers: readonly TracedAnswer[];
  questionAttention: AttentionMemory;
  knowledgeAttention: AttentionMemory;
};

type AttentionMemory = { keys: Float64Array; values: Float64Array };
type Linear = { weight: Float32Array; bias: Float32Array; inputs: number; outputs: number };
type Attention = { query: Linear; key: Linear; value: Linear; out: Linear; decay: Float64Array };
type Gate = { gate: Linear; normWeight: Float32Array; normBias: Float32Array };

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

export class AktModel {
  readonly file: Omit<AktModelFile, "tensors">;
  private readonly skillIndexById: ReadonlyMap<string, number>;
  private readonly itemIndexById: ReadonlyMap<string, number>;
  private readonly width: number;
  private readonly heads: number;
  private readonly conceptEmbedding: Float32Array;
  private readonly questionEmbedding: Float32Array;
  private readonly difficulty: Float32Array;
  private readonly responseEmbedding: Float32Array;
  private readonly itemBias: Float32Array;
  private readonly historyBias: Float32Array;
  private readonly questionAttention: Attention;
  private readonly knowledgeAttention: Attention;
  private readonly firstGate: Gate;
  private readonly secondGate: Gate;
  private readonly hidden: Linear;
  private readonly output: Linear;

  /** Throws when the file isn't a model this code can run. */
  constructor(file: AktModelFile) {
    if (file.formatVersion !== aktFormatVersion) throw new Error(`knowledge tracing model format ${String(file.formatVersion)}; this bridge reads format ${aktFormatVersion}`);
    const { tensors, ...description } = file;
    this.file = description;
    const { width, heads } = file;
    if (!(width > 0) || width % heads !== 0) throw new Error(`width ${width} doesn't divide into ${heads} heads`);
    this.width = width;
    this.heads = heads;
    this.skillIndexById = new Map(file.skillIds.map((id, index) => [id, index]));
    this.itemIndexById = new Map(file.itemIds.map((id, index) => [id, index]));

    const tensor = (name: string, ...shape: number[]): Float32Array => {
      const stored = tensors[name];
      if (!stored) throw new Error(`the knowledge tracing model has no ${name}`);
      const bytes = Buffer.from(stored.data, "base64");
      const size = shape.reduce((product, length) => product * length, 1);
      if (stored.shape.join() !== shape.join() || bytes.length !== size * 4) throw new Error(`${name} should be ${shape.join("×")}`);
      return Float32Array.from({ length: size }, (_, index) => bytes.readFloatLE(index * 4));
    };
    const linear = (name: string, inputs: number, outputs: number): Linear => ({
      weight: tensor(`${name}.weight`, outputs, inputs),
      bias: tensor(`${name}.bias`, outputs),
      inputs,
      outputs,
    });
    const attention = (name: string): Attention => ({
      query: linear(`${name}.q_proj`, width, width),
      key: linear(`${name}.k_proj`, width, width),
      value: linear(`${name}.v_proj`, width, width),
      out: linear(`${name}.out_proj`, width, width),
      // softplus: each head forgets at its own rate
      decay: Float64Array.from(tensor(`${name}.raw_decay`, heads, 1, 1), (raw) => Math.log1p(Math.exp(raw))),
    });
    const gate = (name: string): Gate => ({
      gate: linear(`${name}.gate`, width * 2, width),
      normWeight: tensor(`${name}.norm.weight`, width),
      normBias: tensor(`${name}.norm.bias`, width),
    });
    this.conceptEmbedding = tensor("concept_emb.weight", file.skillIds.length, width);
    this.questionEmbedding = tensor("question_emb.weight", file.itemIds.length, width);
    this.difficulty = tensor("difficulty_scalar.weight", file.itemIds.length, 1);
    this.responseEmbedding = tensor("response_emb.weight", 2, width);
    this.itemBias = tensor("item_bias.weight", file.itemIds.length, 1);
    this.historyBias = tensor("history_bias.weight", 1, 3);
    this.questionAttention = attention("question_self_attn");
    this.knowledgeAttention = attention("knowledge_retriever");
    this.firstGate = gate("gate1");
    this.secondGate = gate("gate2");
    this.hidden = linear("ffn.0", width * 2, width);
    this.output = linear("ffn.3", width, 1);
  }

  static read(filePath: string): AktModel {
    return new AktModel(JSON.parse(fs.readFileSync(filePath, "utf8")) as AktModelFile);
  }

  /** undefined for a skill it wasn't trained on (off every route, or newer than the model). */
  skillIndex(skillId: string): number | undefined {
    return this.skillIndexById.get(skillId);
  }

  itemIndex(itemId: string): number | undefined {
    return this.itemIndexById.get(itemId);
  }

  /** Keeps the newest answers the model has room for. */
  readHistory(allAnswers: readonly TracedAnswer[]): TracedHistory {
    const answers = allAnswers.slice(-(this.file.longestHistory - 1));
    const questions = answers.map((answer) => this.questionFeature(answer));
    const interactions = answers.map((answer, position) =>
      questions[position].map((value, index) => value + this.responseEmbedding[(answer.correct ? this.width : 0) + index]),
    );
    return {
      answers,
      questionAttention: this.remember(this.questionAttention, questions),
      knowledgeAttention: this.remember(this.knowledgeAttention, interactions),
    };
  }

  /** The uncalibrated P(correct) for the next question. Needs at least one earlier answer. */
  probability(history: TracedHistory, question: TracedQuestion): number {
    if (history.answers.length === 0) throw new RangeError("a prediction needs at least one earlier answer");
    const target = this.questionFeature(question);
    const context = this.gated(this.firstGate, this.attend(this.questionAttention, target, history.questionAttention), target);
    const retrieved = this.gated(this.secondGate, this.attend(this.knowledgeAttention, context, history.knowledgeAttention), context);
    // GELU, in its exact form: x·Φ(x)
    const hidden = apply(this.hidden, concatenated(target, retrieved)).map((value) => value * normalCdf(value));
    const features = historyFeatures(history.answers, question.skillIndex);
    const logit =
      apply(this.output, hidden)[0] +
      this.itemBias[question.itemIndex] +
      features.reduce((sum, value, index) => sum + value * this.historyBias[index], 0);
    return sigmoid(logit);
  }

  calibrated(probability: number): number {
    const safe = Math.min(1 - 1e-8, Math.max(1e-8, probability));
    return sigmoid(Math.log(safe / (1 - safe)) / this.file.temperature);
  }

  isUnsure(probability: number): boolean {
    return binaryEntropy(probability) > this.file.unsureAboveEntropy;
  }

  private questionFeature(question: TracedQuestion): Float64Array {
    const { width } = this;
    const difficulty = this.difficulty[question.itemIndex];
    return Float64Array.from(
      { length: width },
      (_, index) => this.conceptEmbedding[question.skillIndex * width + index] + difficulty * this.questionEmbedding[question.itemIndex * width + index],
    );
  }

  private remember(attention: Attention, inputs: readonly Float64Array[]): AttentionMemory {
    const keys = new Float64Array(inputs.length * this.width);
    const values = new Float64Array(inputs.length * this.width);
    inputs.forEach((input, position) => {
      keys.set(apply(attention.key, input), position * this.width);
      values.set(apply(attention.value, input), position * this.width);
    });
    return { keys, values };
  }

  /** One query over the whole history; older answers lose weight with the log of their distance. */
  private attend(attention: Attention, input: Float64Array, memory: AttentionMemory): Float64Array {
    const { width, heads } = this;
    const headWidth = width / heads;
    const length = memory.keys.length / width;
    const query = apply(attention.query, input);
    const context = new Float64Array(width);
    const scores = new Float64Array(length);
    for (let head = 0; head < heads; head += 1) {
      const offset = head * headWidth;
      let highest = -Infinity;
      for (let position = 0; position < length; position += 1) {
        let product = 0;
        for (let index = offset; index < offset + headWidth; index += 1) product += query[index] * memory.keys[position * width + index];
        scores[position] = product / Math.sqrt(headWidth) - attention.decay[head] * Math.log1p(length - 1 - position);
        highest = Math.max(highest, scores[position]);
      }
      let total = 0;
      for (let position = 0; position < length; position += 1) total += scores[position] = Math.exp(scores[position] - highest);
      for (let position = 0; position < length; position += 1) {
        const weight = scores[position] / total;
        for (let index = offset; index < offset + headWidth; index += 1) context[index] += weight * memory.values[position * width + index];
      }
    }
    return apply(attention.out, context);
  }

  private gated({ gate, normWeight, normBias }: Gate, input: Float64Array, residual: Float64Array): Float64Array {
    const open = apply(gate, concatenated(input, residual)).map(sigmoid);
    const mixed = open.map((share, index) => share * input[index] + (1 - share) * residual[index]);
    const mean = mixed.reduce((sum, value) => sum + value, 0) / mixed.length;
    const variance = mixed.reduce((sum, value) => sum + (value - mean) ** 2, 0) / mixed.length;
    return mixed.map((value, index) => ((value - mean) / Math.sqrt(variance + 1e-5)) * normWeight[index] + normBias[index]);
  }
}

/** How often the skill came up, how it went, and how long ago (akt.py `history_features`). */
function historyFeatures(answers: readonly TracedAnswer[], skillIndex: number): [number, number, number] {
  let count = 0;
  let correct = 0;
  let last = 0;
  answers.forEach((answer, position) => {
    if (answer.skillIndex !== skillIndex) return;
    count += 1;
    correct += answer.correct ? 1 : 0;
    last = position + 1;
  });
  return [Math.log1p(count), (correct + 1) / (count + 2), Math.log1p(answers.length + 1 - last)];
}

export function binaryEntropy(probability: number): number {
  const safe = Math.min(1 - 1e-12, Math.max(1e-12, probability));
  return -safe * Math.log(safe) - (1 - safe) * Math.log1p(-safe);
}

function apply({ weight, bias, inputs, outputs }: Linear, input: Float64Array): Float64Array {
  const result = new Float64Array(outputs);
  for (let row = 0; row < outputs; row += 1) {
    let sum = bias[row];
    for (let column = 0; column < inputs; column += 1) sum += weight[row * inputs + column] * input[column];
    result[row] = sum;
  }
  return result;
}

function concatenated(first: Float64Array, second: Float64Array): Float64Array {
  const joined = new Float64Array(first.length + second.length);
  joined.set(first);
  joined.set(second, first.length);
  return joined;
}
