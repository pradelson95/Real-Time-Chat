# Chat privado em tempo real

Aplicação web de chat privado por departamentos, com backend desenvolvido em FastAPI e frontend em React.

> **Licença:** este projeto está protegido por licença proprietária. É proibido copiar, modificar, distribuir ou utilizar o software sem autorização prévia e por escrito do titular. Consulte o arquivo [LICENSE](./LICENSE).

## Prévia do sistema

| Visão geral da administração | Gestão da equipe |
| --- | --- |
| ![Resumo operacional](<./preview/paneles del admin.png>) | ![Administração de equipes](<./preview/adminstracion de equipos.png>) |

| Relatório geral | Chat interno |
| --- | --- |
| ![Relatório geral](<./preview/reporte general.png>) | ![Conversa com administrador](<./preview/chat con admin.png>) |

| Prévia 1 | Prévia 2 |
| --- | --- |
| ![Prévia do painel](<./preview/Captura de pantalla 2026-12-29 205443.png>) | ![Prévia da equipe](<./preview/Captura de pantalla 2026-12-29 205406.png>) |

| Prévia 3 | Prévia 4 |
| --- | --- |
| ![Prévia operacional](<./preview/Captura de pantalla 2026-12-29 205320.png>) | ![Prévia administrativa](<./preview/Captura de pantalla 2026-12-29 205232.png>) |

## Arquitetura

- `backend/app/api`: rotas HTTP e composição dos endpoints.
- `backend/app/core`: configuração e segurança transversal.
- `backend/app/db`: conexão, sessões e inicialização do banco de dados.
- `backend/app/models`: entidades persistidas.
- `backend/app/schemas`: contratos de entrada e saída.
- `backend/app/repositories`: acesso a dados.
- `backend/app/services`: regras de negócio.
- `backend/app/websockets`: conexões, eventos e mensagens em tempo real.
- `backend/tests`: testes automatizados com Pytest.
- `frontend`: interface React, componentes e recursos visuais.

O backend implementa modelos relacionais, funções de agente e administrador, sessões JWT revogáveis, disponibilidade, fila FIFO, transferências, histórico, auditoria, painel administrativo, métricas CSAT, relatório geral e chat WebSocket. O frontend inclui solicitação de atendimento, acesso e registro, espera, conversa privada, mensagens internas entre funcionários, pesquisa de satisfação, histórico, administração, configuração e relatórios.

## Contratos da API

- `GET /api/v1/departments/{slug}/availability`: retorna a quantidade de agentes disponíveis e ocupados.
- `POST /api/v1/conversations`: recebe `department`, `full_name` e `reason`; retorna `conversation_id`, `participant_token` e o agente atribuído.
- `POST /api/v1/auth/register`: recebe `full_name`, `email`, `department` e `password`.
- `POST /api/v1/auth/login`: retorna `access_token`, `refresh_token` e os dados do usuário.
- `POST /api/v1/auth/refresh` e `POST /api/v1/auth/logout`: renovam ou revogam as sessões.
- `PATCH /api/v1/users/me/availability`: altera o estado de disponibilidade do usuário.
- `GET /api/v1/conversations/active` e `GET /api/v1/conversations/history`: retornam conversa ativa e histórico.
- `POST /api/v1/conversations/{id}/close`, `/reject` e `/transfer`: finalizam, devolvem à fila ou transferem um atendimento.
- `POST /api/v1/conversations/{id}/feedback`: registra uma avaliação de 1 a 5 estrelas e um comentário opcional.
- `GET /api/v1/conversations/history/requester`: retorna o histórico privado do solicitante.
- `GET /api/v1/admin/overview`, `/users`, `/queue`, `/conversations`, `/departments` e `/audit`: dados administrativos.
- `GET /api/v1/admin/metrics`: retorna resumo CSAT, respostas e tempo médio da primeira resposta.
- `GET /api/v1/admin/report`: gera o relatório geral por período.
- `GET /api/v1/admin/alerts`: retorna alertas de fila e pausas excedidas.
- `GET /api/v1/users/directory`: retorna os funcionários ativos disponíveis para chat interno.
- `POST /api/v1/conversations/direct/{target_user_id}`: inicia ou obtém uma conversa privada entre funcionários.
- `GET /api/v1/conversations/direct`: lista os chats internos e suas mensagens não lidas.
- `WS /api/v1/ws/agents`: autentica o usuário e recebe atribuições e mensagens internas.
- `WS /api/v1/ws/queue/{id}`: atualiza a posição na fila e informa a atribuição.
- `WS /api/v1/ws/conversations/{id}`: usa os eventos `message`, `typing`, `read`, `presence` e `conversation_closed`.
- `WS /api/v1/ws/direct/{conversation_id}`: mantém mensagens privadas entre funcionários em tempo real.

A seleção de agentes utiliza bloqueios de linha `SKIP LOCKED` no PostgreSQL para evitar atribuições duplicadas. SQLite e os limites de requisições foram configurados para desenvolvimento em um único processo. Para ambientes com múltiplas instâncias são necessários Redis para cache, limitação de requisições e publicação WebSocket, além da configuração adequada do Alembic.

A criação do administrador inicial é opcional e utiliza `BOOTSTRAP_ADMIN_EMAIL` e `BOOTSTRAP_ADMIN_PASSWORD` no arquivo `.env`.

## Funcionalidades implementadas

1. Arquitetura do backend e do frontend.
2. Banco de dados com usuários, departamentos, disponibilidade, conversas e mensagens.
3. Registro, login, hash Argon2, atualização e revogação de tokens JWT.
4. Funções de agente e administrador.
5. Disponibilidade: disponível, ocupado, ausente, almoço e descanso.
6. Fila FIFO e atribuição automática de atendimentos.
7. Finalização, rejeição e transferência de conversas.
8. Mensagens em tempo real por WebSocket.
9. Histórico de atendimentos e conversas internas.
10. Pesquisa de satisfação e comentários dos clientes.
11. Painel administrativo e atividade auditada.
12. Relatório geral com filtros por período.
13. Diretório de funcionários e chats internos individuais.
14. Contadores de mensagens não lidas e alertas visuais.
15. Segurança por função, revogação de sessões e limites HTTP.
16. Testes HTTP e WebSocket escritos com Pytest.

## Desenvolvimento local

Requer Python 3.11 ou posterior. Crie um ambiente virtual, instale o projeto em modo editável e copie `.env.example` para `.env`.

Antes do primeiro início, configure `BOOTSTRAP_ADMIN_EMAIL` e uma senha segura em `.env`. O registro público cria contas com a função de agente; somente uma conta administradora pode promover outras contas.

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
uvicorn app.main:app --reload --app-dir backend
```

Em outro terminal, inicie o frontend React com Vite:

```powershell
cd frontend
npm install
npm run dev
```

Abra `http://127.0.0.1:5173`. O Vite encaminha `/api` e WebSocket para o backend em `127.0.0.1:8001`. Se o backend utilizar outra porta, defina `VITE_BACKEND_URL` antes de iniciar o frontend.

O banco local é criado e preenchido automaticamente na inicialização. A documentação interativa do FastAPI estará disponível em `/docs`.

Para produção, configure PostgreSQL, uma `SECRET_KEY` aleatória com pelo menos 32 caracteres e variáveis de ambiente adequadas.

Execute os testes a partir da raiz do projeto:

```powershell
python -m pytest -q
```
