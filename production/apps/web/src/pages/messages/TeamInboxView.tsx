import { useCallback, useEffect, useState } from "react";
import {
  teamOverview,
  type TeamGroupDto,
  type TeamPersonDto,
  type TeamTarget,
} from "../../api/team-inbox.js";
import { formatEventDateTime } from "../../shared/datetime.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";
import { TeamConversation } from "./TeamConversation.js";
import { GroupMembers, NewGroupForm } from "./TeamGroupForms.js";
import { control } from "./team-ui.js";
import { EmptyState, SkeletonStack } from "./ui.js";

interface Choice {
  key: string;
  title: string;
  last: string | null;
  target: TeamTarget;
}
interface Overview {
  people: TeamPersonDto[];
  groups: TeamGroupDto[];
}

const personChoice = (p: TeamPersonDto): Choice => ({
  key: `p:${p.id}`,
  title: p.active ? p.name : `${p.name} (desativado)`,
  last: p.last,
  target: { peer: p.id },
});
const groupChoice = (g: TeamGroupDto): Choice => ({
  key: `g:${g.id}`,
  title: g.name,
  last: g.last,
  target: { group: g.id },
});

/** No telefone, uma caixa de escolha; no computador, a lista com a data da última mensagem. */
function ConversationList({
  groups,
  people,
  current,
  onSelect,
}: {
  groups: Choice[];
  people: Choice[];
  current: string;
  onSelect: (key: string) => void;
}) {
  const sections = [
    { title: "Grupos", choices: groups },
    { title: "Colegas", choices: people },
  ].filter((s) => s.choices.length > 0);
  return (
    <>
      <label className="flex flex-col gap-1 text-sm font-semibold md:hidden">
        Conversa
        <select
          className={`${control} w-full`}
          value={current}
          onChange={(event) => onSelect(event.target.value)}
        >
          {sections.map((s) => (
            <optgroup key={s.title} label={s.title}>
              {s.choices.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="hidden max-h-[60dvh] overflow-y-auto md:block">
        {sections.map((s) => (
          <div key={s.title}>
            <h3 className="mt-3 text-xs font-semibold text-text-soft">{s.title}</h3>
            {s.choices.map((c) => (
              <button
                type="button"
                key={c.key}
                aria-pressed={c.key === current}
                className="flex min-h-12 w-full items-center justify-between gap-2 border-b border-l-2 border-b-border border-l-transparent px-2 text-left text-sm aria-pressed:border-l-brand-action aria-pressed:font-semibold"
                onClick={() => onSelect(c.key)}
              >
                <span className="min-w-0 truncate">{c.title}</span>
                {c.last && (
                  <span className="shrink-0 text-xs text-text-soft">
                    {formatEventDateTime(c.last)}
                  </span>
                )}
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

/** Conversas privadas e de grupo entre os usuários da organização. */
export function TeamInboxView() {
  const { user } = useShellData();
  const [data, setData] = useState<Overview>();
  const [selected, setSelected] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  usePageChrome({ subtitle: "Conversas da equipe" });

  const load = useCallback(() => {
    teamOverview().then(
      (next) => {
        setData(next);
        setError("");
      },
      (err: unknown) => setError(mensagemDeCarregamento(err, "a lista de conversas")),
    );
  }, []);
  useEffect(load, [load]);

  if (!data) {
    return error ? (
      <InlineError message={error} variant="banner" />
    ) : (
      <SkeletonStack widths={["30%", "70%", "50%"]} />
    );
  }

  const groups = data.groups.map(groupChoice);
  const people = data.people.map(personChoice);
  const all = [...groups, ...people];
  const current = all.find((c) => c.key === selected) ?? all[0];
  if (!current) {
    return (
      <EmptyState
        title="Ainda não há colegas para conversar"
        description="Quando houver outro usuário ativo na organização, ele aparece aqui."
      />
    );
  }
  const canWrite = temCapacidade(user, "business.write");
  const group = data.groups.find((g) => `g:${g.id}` === current.key);
  const person = data.people.find((p) => `p:${p.id}` === current.key);

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-2xl border border-border bg-surface p-3 md:grid-cols-[minmax(16rem,24rem)_minmax(0,1fr)] md:p-5">
      <aside className="flex min-w-0 flex-col gap-2">
        <ConversationList
          groups={groups}
          people={people}
          current={current.key}
          onSelect={(key) => {
            setSelected(key);
            setCreating(false);
          }}
        />
        {canWrite && data.people.some((p) => p.active) && (
          <button type="button" className={control} onClick={() => setCreating(true)}>
            Novo grupo
          </button>
        )}
        <p className="text-xs text-text-soft">
          Só os participantes leem. O texto é guardado cifrado no servidor.
        </p>
      </aside>
      {creating ? (
        <NewGroupForm
          people={data.people}
          onDone={(groupId) => {
            setCreating(false);
            if (!groupId) return;
            setSelected(`g:${groupId}`);
            load();
          }}
        />
      ) : (
        <TeamConversation
          key={current.key}
          title={current.title}
          target={current.target}
          readOnly={person?.active === false}
          canWrite={canWrite}
          onSent={load}
        >
          {group && (
            <GroupMembers
              group={group}
              people={data.people}
              me={user?.id ?? ""}
              canWrite={canWrite}
              onChanged={load}
            />
          )}
        </TeamConversation>
      )}
    </div>
  );
}
