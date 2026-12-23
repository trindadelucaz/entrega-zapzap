# Entrega Zap

Backend Node 24 com SQLite e painel privado de entregas. Sem dependências npm externas. Os envios começam **pausados** (`DELIVERY_ENABLED=false`).

## O que faz

- Recebe compras pagas por integrações de webhook e grava antes de responder, sem aguardar o envio do WhatsApp.
- Usa integração + ID do pagamento para evitar duplicação sem confundir pedidos de checkouts diferentes.
- Mantém um catálogo configurável de produtos, links, tokens e blocos de mensagem.
- Combina automaticamente os produtos reconhecidos na mesma compra por WhatsApp de entrega. Se uma compra tiver produtos atribuídos a números diferentes, cria uma entrega para cada número.
- Os produtos atuais de Carnes e Produtos Próprios são criados automaticamente na primeira inicialização, preservando o comportamento anterior.
- Telefone inválido vira falha no relatório, com nome, e-mail e telefone original para atendimento manual.
- Não cria usuários no Lovable. Mantenha o webhook atual que libera o acesso.
- Registra toda venda paga em formato reconhecido, mesmo com produto não cadastrado, item adicional desconhecido ou integração pausada.
- Não envia alertas por e-mail.

## Painel

Abra `https://SEU-DOMINIO/admin`. A tela do **Entrega Zap** solicita a senha definida em `ADMIN_TOKEN` (gere um segredo forte exclusivo, mínimo 24 caracteres). A sessão usa cookie `HttpOnly`, `SameSite=Strict` e `Secure` em HTTPS; o painel também oferece a opção de manter o acesso por sete dias e um botão para sair. Requisições administrativas por API continuam podendo usar `Authorization: Bearer ADMIN_TOKEN`.

O relatório exibe nome, telefone, e-mail, ferramenta, status, horário, tentativas e código da falha. Tem busca, filtros de status/período, páginas de 50 registros e atualização a cada 30 segundos. “Precisam de atenção” reúne falhas/resultados incertos ainda não resolvidos. Marcar como resolvido registra atendimento manual e **não muda o status de entrega nem reenvia mensagem**. Tentativas de login e sessões revogadas são persistidas no SQLite, portanto o bloqueio e o logout continuam válidos após reinícios.

### Produtos

A aba **Produtos** permite cadastrar e editar uma entrega sem alterar o backend:

- nome e código interno;
- link de acesso, tutoriais e token compartilhado do produto;
- bloco da mensagem com prévia;
- tipo principal ou complemento e, para complementos, o produto principal obrigatório;
- ordem e situação ativa/inativa. A situação também pode ser alterada diretamente pela chavinha no card.
- WhatsApp responsável pela entrega; complementos podem herdar o número do produto principal.

Variáveis aceitas: `{{nome_cliente}}`, `{{email_cliente}}`, `{{nome_produto}}`, `{{link_acesso}}`, `{{link_tutoriais}}` e `{{token_acesso}}`. Produto pausado deixa de ser reconhecido em novas compras, mas o histórico e as mensagens já gravadas permanecem intactos.

Um complemento ativo exige que o produto principal também esteja ativo. O painel impede desligar o principal antes dos complementos. Se um checkout enviar um complemento sem o principal obrigatório, a compra é registrada como falha para análise e nenhuma mensagem é enviada. **Calculadora de Produtos Próprios** é migrada automaticamente como complemento de **Calculadora de Precificação de Carnes**.

### Integrações

A aba **Integrações** separa a origem da venda do conteúdo entregue. Uma integração representa uma conta/checkout e pode vincular vários produtos. O mesmo produto também pode existir em mais de uma integração, com IDs externos diferentes.

Há duas formas de autenticação:

- **Token gerado pelo Entrega Zap:** o valor é exibido uma única vez para ser copiado ao checkout.
- **Token gerado pelo gateway:** o valor fornecido pelo checkout é colado no Entrega Zap.

Novas integrações recebem uma URL exclusiva em `/webhooks/integrations/CHAVE`. O token pode chegar diretamente no header `Authorization`, como `Bearer TOKEN`, ou em `X-Webhook-Token`. Somente o hash e os quatro últimos caracteres ficam armazenados. Tokens gerados pelo Entrega Zap podem ser substituídos no painel; a integração legada continua seguindo `WIAPY_SECRET` no Railway.

Os IDs externos são vinculados por integração, portanto dois checkouts podem usar o mesmo ID sem conflito. A tela mostra eventos recebidos, último diagnóstico e quantidade de produtos vinculados. Um formato ainda não reconhecido responde `200` sem criar entrega e aparece como diagnóstico para adaptação segura; payloads completos e dados desnecessários não são armazenados.

Cada compra salva uma cópia da mensagem montada no momento do recebimento. Alterar um produto posteriormente não muda reenvios ou registros antigos. Antes de ativar uma nova integração, selecione o produto em **Testar uma entrega** e envie para um telefone controlado.

“Aceita pela Meta” e “Enviada” não confirmam entrega. Só “Entregue” ou “Lida” confirmam. O erro 131026 não prova que o telefone não tem WhatsApp: há outras causas possíveis. O painel mostra essa limitação.

### Vendas com produto não cadastrado

- Se a oferta ou o produto principal não estiver vinculado (ou estiver pausado), a venda aparece como **Produto não cadastrado** e nada é enviado.
- Se só um adicional não for reconhecido, o cliente recebe o restante e a venda mostra **Não entregue** com o nome do item.
- Depois de vincular o código na integração, **Entregar agora** envia apenas o que faltou. Um item pago que não tem entrega deve ser cadastrado como complemento com a opção **Só registrar, sem enviar mensagem**.
- Venda recebida com a integração pausada fica como falha, pronta para **Corrigir / reenviar**.

Formatos de payload desconhecidos continuam aparecendo só no diagnóstico da integração.

## Recuperação de vendas

A aba **Recuperação** lembra quem gerou Pix e não pagou ou saiu do checkout. Começa em **Simulação** e só vale para produtos configurados.

- **Por produto:** Pix e checkout são sequências separadas, cada uma com 1 a 5 mensagens, texto, imagem opcional e espera própria. Também dá para escolher o número e copiar as mensagens de outro produto.
- **Números:** em WhatsApps, cada número serve para **Entregas e suporte** ou **Recuperação**. Número de recuperação nunca entrega compra. Um produto pode usar o número de recuperação (vários dividem as pessoas), um específico ou o mesmo da entrega.
- **Origem:** Wiven usa `TRANSACTION_CREATED` com Pix. Wiapy usa pagamento `unpaid` com Pix e carrinho abandonado (`payment: null`). A Wiapy não envia o link do checkout, que precisa ser cadastrado. O produto do carrinho é aprendido pelo `checkout.id` de um pagamento anterior.
- **Encerra quando:** houver compra aprovada (mesmo pedido, telefone ou e-mail), resposta ou pedido para parar. Uma sequência por pessoa a cada 7 dias.
- **Proteção:** horário e domingo configuráveis, intervalo sorteado, limite diário com aquecimento (10 no primeiro dia, mais 5 por dia até o máximo) e pausa automática do número com 3 pedidos para parar, 3 recusas ou 5 mensagens seguidas sem entrega.
- O modo real exige as confirmações da Evolution (`MESSAGES_UPDATE` e `MESSAGES_UPSERT`). O texto das respostas não é armazenado. Registros são apagados após 90 dias.
- Links de checkout recebem `src=entregazap_recuperacao`. "Compraram depois" não prova que a mensagem causou a compra.

## Railway

1. Use os arquivos na raiz do repositório e conecte-o a um serviço Railway. O Dockerfile inicia Node 24.
2. Adicione um volume em `/data`; `DB_PATH=/data/deliveries.sqlite`. Use **uma única réplica** e configure backups.
3. Cadastre as variáveis de `.env.example` no Railway. Nunca envie `.env`, token Meta, segredo do app ou banco ao GitHub.
4. Gere `WIAPY_SECRET`, `ADMIN_TOKEN` e `META_VERIFY_TOKEN` diferentes com `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
5. Preencha `META_TOKEN` com o token autorizado ao número/conta e `META_APP_SECRET` com o segredo do **aplicativo atual**. Confira acesso e validade do token na Meta.
6. Os IDs e nomes de modelo estão preenchidos em `.env.example`. Confirme que correspondem à conta real e aos modelos aprovados em `pt_BR`.
7. Gere o domínio público. `/health` deve responder apenas `ok:true`; o modo operacional não é exposto publicamente. `/admin` deve pedir senha.
8. Cadastre o callback Meta `https://SEU-DOMINIO/webhooks/meta` e o valor de `META_VERIFY_TOKEN` no campo de verificação. Ele é um segredo próprio, diferente do token de acesso Meta. Assine o campo `messages` e confirme que o app está inscrito na WABA. Sem essa inscrição, os status não chegam.
9. Faça os testes controlados descritos abaixo antes de configurar vendas reais.

## Teste e ativação

- Com `DELIVERY_ENABLED=false`, compras válidas ficam na fila e nenhuma mensagem é enviada.
- Para simulação: `DELIVERY_ENABLED=true`, `DRY_RUN=true`. Use banco/ambiente de teste separado: pedidos simulados são consumidos e não se tornam envios reais ao mudar o modo.
- Para teste real: confirme os dois modelos aprovados e as credenciais, use o próprio telefone com autorização e IDs de compra fictícios, então configure `DELIVERY_ENABLED=true`, `DRY_RUN=false`.
- Confira mensagem no telefone e status `delivered` ou `read` no relatório para Carnes e combo. Teste pedido repetido, telefone inválido e webhook assinado.
- Conecte a Wiapy ao ambiente real somente após concluir a validação. Confira também se o acesso do comprador já está liberado no Lovable.

## Wiapy

Adicione **uma nova integração**, preservando a integração Lovable de criação de usuário:

- Evento: pagamento aprovado do checkout de Carnes.
- Método: POST.
- URL: `https://SEU-DOMINIO/webhooks/wiapy`.
- Header `authorization`: valor exato de `WIAPY_SECRET`, sem `Bearer`.
- Corpo: objeto de venda (conteúdo de `data` nos logs), não o envelope do log.

Eventos enviados pelo botão de teste da Wiapy com `x-wiapy-test: true` são ignorados de propósito. Na primeira inicialização, os IDs existentes são migrados automaticamente para **Checkout principal**, sem trocar a URL atual. Para uma nova oferta, crie o produto na aba **Produtos** e vincule o ID recebido em `products[].id` ou `checkout.orderbump[].id` dentro da aba **Integrações**.

Use segredo novo, diferente do Lovable. Não reutilize credenciais compartilhadas em conversa. Não grave CPF, tracking ou payload completo: o banco armazena apenas os campos necessários ao envio e atendimento.

## Falhas e limites

HTTP 429 permite até cinco tentativas com espera crescente. Timeout, falha de rede, HTTP 5xx, resposta ambígua ou reinício durante envio ficam como resultado incerto: não são reenviados automaticamente, pois a Meta pode já ter aceitado. Falhas assíncronas aparecem pelo webhook. Status confirmados não regridem por callbacks atrasados.

Não há transação conjunta com o Lovable: a mensagem pode chegar antes da liberação se o outro webhook atrasar ou falhar. Esta versão depende da integração atual de acesso; valide com compra controlada antes de ativar.

`GET /admin/deliveries` também aceita `Authorization: Bearer ADMIN_TOKEN`, com filtros `q`, `state`, `from`, `to`, `page`. Datas usam o fuso UTC−3 e incluem todo o dia final. Todo endpoint administrativo requer autenticação e não permite cache.

## Local

Copie `.env.example` para `.env`, preencha os segredos, execute `npm test` e `npm start`. Node >=24. O banco padrão fica em `data/`.

## Referências

- Meta Cloud API: https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api
- Webhooks: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview
- Railway volumes: https://docs.railway.com/volumes


## Evolution

### Confirmação de entrega (Entregue / Lida)

Em **WhatsApps**, o botão **Ativar confirmação** grava na Evolution o webhook `MESSAGES_UPDATE` com um header próprio (`x-entrega-zap-token`). Isso é necessário porque a Evolution v2 envia no corpo a chave da instância, ou nenhuma chave, e não a chave global. Mensagens enviadas antes da ativação continuam como **Enviada, sem confirmação**.

### Fila

WhatsApp desconectado não gasta tentativas: o pedido espera e sai quando o número voltar. `SEND_GAP_MS` (padrão 6000) define o intervalo médio entre mensagens.

No serviço de entregas, configure `WHATSAPP_PROVIDER=evolution`, `EVOLUTION_URL` (HTTPS, sem `/manager`), `EVOLUTION_INSTANCE`, `EVOLUTION_API_KEY` e `PRODUCTS_ACCESS_TOKEN` (senha entregue ao comprador do combo). `EVOLUTION_API_KEY` deve ser a chave global `AUTHENTICATION_API_KEY` da instalação Evolution, pois o painel usa essa autorização para criar e administrar instâncias. Conserve `DELIVERY_ENABLED=false` e `DRY_RUN=true` durante a configuração. As variáveis Meta podem permanecer; não são usadas para enviar quando o provedor é Evolution.

`EVOLUTION_INSTANCE` identifica a conexão inicial já existente e `EVOLUTION_CONNECTION_NAME` define o nome amigável dela no painel. `PUBLIC_URL` é opcional, mas recomendado para fixar o domínio público usado nos callbacks. Na primeira inicialização desta versão, a instância atual é migrada automaticamente como conexão principal; produtos principais existentes são associados a ela e complementos continuam herdando a conexão do principal.

Para a instância inicial, habilite o webhook com URL `https://SEU-DOMINIO/webhooks/evolution`, evento `MESSAGES_UPDATE`, e desative **Webhook by Events**. Novas conexões criadas no painel recebem automaticamente uma instância, um token exclusivo e esse webhook. O banco conserva somente o hash do token usado para validar callbacks; a chave global e os tokens nunca são enviados ao navegador. Callbacks sem autenticação ou de instância desconhecida são rejeitados.

O painel consulta a conexão a cada 30 segundos. Antes do envio, o sistema consulta se o telefone tem WhatsApp; um resultado negativo aparece como falha para atendimento pelo e-mail. Uma consulta indisponível causa tentativa posterior. Confirmação de envio não equivale à entrega: somente os eventos de entrega/leitura confirmam esses estados. Sem eventos, o registro permanece aceito pela API.

### Conexões pelo painel

A aba **WhatsApps** lista cada conexão, número conectado, instância, produtos vinculados, última consulta e última conexão observada. **Adicionar WhatsApp** cria uma instância separada e mostra o QR Code sem alterar a conexão atual. Quando uma sessão estiver desconectada, **Gerar QR Code** reconecta somente aquela instância. **Trocar número** exige confirmação e encerra somente a sessão selecionada; os outros números continuam funcionando.

Na aba **Produtos**, cada produto principal pode ser direcionado para uma conexão. Um complemento pode usar uma conexão própria ou a opção **Mesmo WhatsApp do produto principal**. Os cards deixam explícito qual número fará a entrega. Se uma mesma compra contiver produtos destinados a conexões diferentes, o sistema separa as mensagens por conexão, mas mantém o ID do pagamento como chave global para que a repetição do webhook não duplique nenhuma delas.

O painel não altera variáveis do Railway. A conexão definida por `EVOLUTION_INSTANCE` permanece como principal e serve de seleção inicial para novos produtos. A chave configurada em `EVOLUTION_API_KEY` precisa ter permissão global para criar, consultar, conectar e encerrar instâncias.

Timeout ou erro depois de iniciar o envio fica incerto, sem repetição automática. Reinício durante envio também fica incerto. Pedidos duplicados são ignorados pelo ID do pagamento. Os eventos recebidos antes da resposta do envio são reaplicados quando o ID da mensagem fica disponível.

Antes de habilitar envios reais, teste com comprador fictício e seu próprio telefone, confira o texto e os callbacks. Ativar `DELIVERY_ENABLED=true` processa todas as compras já na fila; revise a fila para evitar entregar novamente compras atendidas manualmente.

### Teste isolado no painel

O formulário “Testar entrega” faz um envio real ao telefone informado sem ativar a fila, mesmo com `DRY_RUN=true`. Exige autenticação de administrador, header de ação e configuração Evolution. Cada teste tem um ID independente, aparece como “Teste de entrega” e não é reenviado quando o mesmo pedido HTTP é repetido. Falhas de pré-consulta são registradas sem repetição automática neste teste. Para testar o outro texto, altere o campo de acesso.

### Atendimento e reenvio

O painel inicia em **Vendas reais**, com filtros para **Testes** e **Todos**. Números de teste têm ID `test:` e ficam fora dos totais de vendas.

Em registros com falha, resultado incerto ou simulação, **Corrigir / reenviar** permite confirmar um telefone e reenfileirar o acesso. Requer modo real ativado. Entregas aceitas, em andamento, entregues ou lidas não podem ser reenviadas por essa ação. Resultados incertos exigem confirmação explícita após conferir o WhatsApp. Cada ação tem chave de idempotência e verifica se o status mudou antes de reenfileirar.

O telefone original da compra permanece preservado. **Histórico** mostra os envios anteriores; callbacks de mensagens antigas atualizam o histórico sem alterar a tentativa atual. Reenvio de registro simulado fica disponível sem nova compra.

**Consultar possível nono dígito** consulta o número original e, quando aplicável, a versão brasileira com nono dígito. Só sugere se o original não for encontrado e o candidato for encontrado. A existência de WhatsApp não comprova identidade: o administrador confirma o telefone e o envio.

A conexão é consultada a cada 30 segundos. O painel mostra última consulta e o início **observado** de uma desconexão, persistido no banco; não é necessariamente a hora exata em que o WhatsApp desconectou. Falha de consulta é distinguida de desconexão confirmada.
