-- Rode uma vez em: Supabase > SQL Editor.
create table if not exists boletas (
  id uuid primary key default gen_random_uuid(),
  codigo_externo text unique not null,
  equipe_nome text default '', agente_nome text default '',
  tipo_atividade text default '', data_atividade date,
  area text default '', municipio text default 'Santos',
  setor_censitario text default '', quart text default '',
  tipo_trabalho text default '', prog_retorno text default '',
  email_calendario text default '', criado_por text default '',
  criado_em timestamptz default now()
);
alter table boletas add column if not exists agente_nome text default '';

create table if not exists imoveis (
  id uuid primary key default gen_random_uuid(),
  boleta_id uuid not null references boletas(id) on delete cascade,
  cad_ou_os text default '', endereco text default '', numero text default '',
  compl text default '', trab boolean default false, pend text default ''
);

create table if not exists recipientes (
  id uuid primary key default gen_random_uuid(),
  boleta_id uuid not null references boletas(id) on delete cascade,
  imovel_id uuid references imoveis(id) on delete cascade,
  ordem_entrada int, salvo_confirmado boolean default false,
  tipo_recipiente text default '', exist int default 0, com_agua int default 0,
  com_larva text default '',
  med_mecanico boolean default false, med_prod_alter boolean default false,
  med_focal boolean default false, med_perifocal boolean default false,
  med_nebulizacao boolean default false
);

create table if not exists amostras_larvas (
  id uuid primary key default gen_random_uuid(),
  boleta_id uuid not null references boletas(id) on delete cascade,
  recipiente_id uuid references recipientes(id) on delete cascade,
  origem text default '', codigo_amostra text default '', exam text default '',
  ae_aeg text default '', ae_aab text default ''
);

create table if not exists equipes (
  id uuid primary key default gen_random_uuid(),
  codigo_externo text unique not null,
  nome_equipe text default '', area_atuacao text default '',
  supervisor text default '', agentes text default '',
  ativa boolean default true, criado_em timestamptz default now()
);

-- ATENÇÃO: ACESSO ABERTO, SOMENTE PARA A FASE DE TESTES.
-- Quem tiver a URL e a chave pública lê, altera e apaga tudo.
-- Troque por regras com login antes de usar dados reais de moradores.
do $$
declare t text;
begin
  foreach t in array array['boletas','imoveis','recipientes','amostras_larvas','equipes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists teste_aberto on %I', t);
    execute format('create policy teste_aberto on %I for all using (true) with check (true)', t);
  end loop;
end $$;
