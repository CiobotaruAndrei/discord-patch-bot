import type { PathWithOptions, PossibleOption, RequiredOption } from "../command-catalog/commandOptions.js";

interface OptionSource<User = unknown, Channel = unknown, Role = unknown, Attachment = unknown> {
  getString?: (name: string, required?: boolean) => string | null;
  getInteger?: (name: string, required?: boolean) => number | null;
  getNumber?: (name: string, required?: boolean) => number | null;
  getBoolean?: (name: string, required?: boolean) => boolean | null;
  getUser?: (name: string, required?: boolean) => User | null;
  getChannel?: (name: string, required?: boolean) => Channel | null;
  getRole?: (name: string, required?: boolean) => Role | null;
  getAttachment?: (name: string, required?: boolean) => Attachment | null;
}

export interface ReceivedOptions<Path extends PathWithOptions, User, Channel, Role, Attachment> {
  text: (name: RequiredOption<Path, "string">) => string;
  textIfGiven: (name: PossibleOption<Path, "string">) => string | null;
  integer: (name: RequiredOption<Path, "integer">) => number;
  integerIfGiven: (name: PossibleOption<Path, "integer">) => number | null;
  number: (name: RequiredOption<Path, "number">) => number;
  confirmed: (name: PossibleOption<Path, "boolean">) => boolean;
  user: (name: RequiredOption<Path, "user">) => User;
  userIfGiven: (name: PossibleOption<Path, "user">) => User | null;
  channel: (name: RequiredOption<Path, "channel">) => Channel;
  channelIfGiven: (name: PossibleOption<Path, "channel">) => Channel | null;
  role: (name: RequiredOption<Path, "role">) => Role;
  roleIfGiven: (name: PossibleOption<Path, "role">) => Role | null;
  attachmentIfGiven: (name: PossibleOption<Path, "attachment">) => Attachment | null;
}

export function optionsOf<const Path extends PathWithOptions, User, Channel, Role, Attachment>(
  interaction: { options?: OptionSource<User, Channel, Role, Attachment> | null },
  ...paths: readonly [Path, ...Path[]]
): ReceivedOptions<Path, User, Channel, Role, Attachment> {
  const source = interaction.options ?? {};

  function received<Value>(name: string, value: Value | null | undefined): Value {
    if (value === null || value === undefined) throw new Error(`Comanda /${paths[0]} a venit fara optiunea obligatorie ${name}`);
    return value;
  }

  return {
    text: name => received(name, source.getString?.(name, true)),
    textIfGiven: name => source.getString?.(name, false) ?? null,
    integer: name => received(name, source.getInteger?.(name, true)),
    integerIfGiven: name => source.getInteger?.(name, false) ?? null,
    number: name => received(name, source.getNumber?.(name, true)),
    confirmed: name => source.getBoolean?.(name, false) === true,
    user: name => received(name, source.getUser?.(name, true)),
    userIfGiven: name => source.getUser?.(name, false) ?? null,
    channel: name => received(name, source.getChannel?.(name, true)),
    channelIfGiven: name => source.getChannel?.(name, false) ?? null,
    role: name => received(name, source.getRole?.(name, true)),
    roleIfGiven: name => source.getRole?.(name, false) ?? null,
    attachmentIfGiven: name => source.getAttachment?.(name, false) ?? null
  };
}
