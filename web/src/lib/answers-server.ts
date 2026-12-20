import "server-only";
import { q } from "./db";
import { answerStore } from "./answers";

/** The user's saved answers to the common form questions, on this computer's database (lib/answers.ts holds the rules of them). */
export const answers = answerStore({ q });
