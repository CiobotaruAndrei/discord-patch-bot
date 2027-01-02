import { memberOf, textOf } from "../../shared/unknownValues.js";

const MAX_CUSTOM_ID_LENGTH = 100;

export interface PressedButton<Action extends string> {
  action: Action;
  subject: string;
}

export interface ButtonFamily<Action extends string> {
  readonly prefix: string;
  readonly actions: readonly Action[];
  id: (action: Action, subject: string) => string;
  read: (customId: unknown) => PressedButton<Action> | null;
}

function buttonFamily<const Action extends string>(prefix: string, actions: readonly Action[]): ButtonFamily<Action> {
  return {
    prefix,
    actions,
    id(action, subject) {
      const customId = `${prefix}:${action}:${subject}`;
      if (!subject || customId.length > MAX_CUSTOM_ID_LENGTH) throw new RangeError(`Id de buton invalid pentru ${prefix}:${action}`);
      return customId;
    },
    read(customId) {
      const [family, received, ...rest] = textOf(customId).split(":");
      const action = memberOf(actions, received);
      const subject = rest.join(":");
      return family === prefix && action && subject ? { action, subject } : null;
    }
  };
}

export const AD_REQUEST_BUTTONS = buttonFamily("ad-request", ["approve", "reject"]);
export const PERMISSION_REQUEST_BUTTONS = buttonFamily("permission-request", ["approve", "reject"]);
export const APPEAL_BUTTONS = buttonFamily("moderation-appeal", ["open", "accept", "reject"]);
