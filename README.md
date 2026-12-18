# Doces e Salgados — Gestão Financeira

Sistema de gestão da loja Doces e Salgados: cadastros, fichas técnicas, precificação,
pedidos, recebíveis, despesas, estoque, produção e relatórios.

A interface é a mesma página única original (`index.html`, HTML + CSS + JavaScript),
preservada tela por tela. O que mudou foi a base: os dados agora ficam em um banco
PostgreSQL no servidor, com login e permissões, em vez do `localStorage` do navegador.

## Arquitetura

| Camada | Tecnologia | Onde |
| --- | --- | --- |
| Interface | `index.html` (HTML/CSS/JS) servido pelo Vite | `index.html`, `client/` |
| Cálculos financeiros | módulo único, usado pela tela e pela API | `shared/finance.js` |
| API | Node.js + Express | `backend/server.js` |
| Banco | PostgreSQL | serviço `db` do Compose |

- `shared/finance.js` é a **única** implementação das fórmulas (custos, taxas,
  descontos, subsídios, lucro, preço sugerido). A tela e os relatórios do servidor
  usam o mesmo código, então o número da tela e o do relatório nunca divergem.
- A interface mantém o objeto `db` que já existia; cada alteração é enviada ao
  servidor por diferença (`POST /api/sync`), que grava nas tabelas normalizadas.
- Permissões são verificadas **no servidor** em cada escrita, não apenas escondidas
  na interface.

## Executar

```bash
docker compose -f docker-compose.base44.yml up -d
```

- Interface: http://localhost:3000
- API: http://localhost:4000/api/health (interna; a interface acessa por `/api`)

No primeiro acesso o sistema pede a criação do usuário administrador.
Os dados ficam no volume `db_data`.

Testes dos cálculos:

```bash
docker compose exec -T api npm test
```

## Papéis

| Ação | Administrador | Atendente |
| --- | --- | --- |
| Registrar vendas | sim | sim |
| Ver produtos, pedidos, relatórios | sim | sim |
| Cadastrar produtos, receitas, ingredientes | sim | não |
| Configurar taxas das plataformas | sim | não |
| Excluir registros | sim | não |
| Gerenciar usuários e ver histórico | sim | não |

O atendente não consegue gravar cadastros nem configurações mesmo chamando a API
diretamente (o servidor responde 403).

## Dados e segurança

- Senhas guardadas com `scrypt` (sal por usuário); sessão em cookie `HttpOnly`.
- Toda alteração relevante é registrada no histórico (`audit_log`), visível em
  **Histórico** para o administrador.
- **Backup** baixa um JSON completo; **Restaurar** envia o arquivo ao servidor.
- Quem já usava a versão anterior: ao entrar pela primeira vez, o sistema oferece
  enviar os dados que estavam no navegador para o servidor (os dados originais
  permanecem no navegador).
- Recuperação de senha: o administrador gera um código de redefinição para o usuário
  em **Usuários → Redefinir senha**. Não há envio de e-mail (nenhum serviço de e-mail
  está configurado); o código é entregue pelo próprio administrador.

## Limites desta versão

- O registro de pedidos é manual. Não há integração com as APIs oficiais do iFood ou
  da 99; a estrutura (taxas, subsídios e cópia das taxas por pedido) já está pronta
  para receber essa integração.
- Exportação em CSV (vendas e resumo) e PDF pela impressão do navegador. Não há
  biblioteca de Excel.
- O controle de estoque pode ser desligado em **Estoque → Desativar controle**; nesse
  modo nenhuma baixa automática é feita.
- Credenciais do banco no Compose são de desenvolvimento local.
