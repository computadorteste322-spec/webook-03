require('dotenv').config();
const express = require('express');
const axios = require('axios');
const crypto = require('crypto');
const cors = require('cors');
const app = express();

// ============= CONFIGURAÇÕES =============
const FACEBOOK_PAGE_ACCESS_TOKEN = process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
const WEBHOOK_VERIFY_TOKEN = process.env.WEBHOOK_VERIFY_TOKEN || 'meu_token_seguro_123';
const PLATFORM_API_TOKEN = process.env.PLATFORM_API_TOKEN;
const PLATFORM_API_URL = process.env.PLATFORM_API_URL;
const PORT = process.env.PORT || 3000;

// ============= MIDDLEWARES =============
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true }));

// Middleware de logs detalhados
app.use((req, res, next) => {
    const timestamp = new Date().toISOString();
    console.log(`${timestamp} - ${req.method} ${req.path}`);
    
    if (req.method === 'POST') {
        console.log('Body:', JSON.stringify(req.body, null, 2));
    }
    
    next();
});

// ============= ROTAS PRINCIPAIS =============

// Página inicial para verificar se está funcionando
app.get('/', (req, res) => {
    res.json({
        status: 'Instagram Webhook Online! 🚀',
        timestamp: new Date().toISOString(),
        endpoints: {
            webhook: '/webhook/instagram',
            test: '/test',
            send_message: '/send-instagram-message'
        }
    });
});

// ============= VERIFICAÇÃO DA WEBHOOK =============
app.get('/webhook/instagram', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    
    console.log('🔐 VERIFICAÇÃO DE WEBHOOK:');
    console.log(`Mode: ${mode}`);
    console.log(`Token recebido: ${token}`);
    console.log(`Token esperado: ${WEBHOOK_VERIFY_TOKEN}`);
    console.log(`Challenge: ${challenge}`);
    
    if (mode === 'subscribe' && token === WEBHOOK_VERIFY_TOKEN) {
        console.log('✅ WEBHOOK VERIFICADA COM SUCESSO!');
        res.status(200).send(challenge);
    } else {
        console.log('❌ FALHA NA VERIFICAÇÃO DA WEBHOOK');
        res.status(403).json({
            error: 'Token inválido',
            received: token,
            expected: WEBHOOK_VERIFY_TOKEN
        });
    }
});

// ============= RECEBER EVENTOS DO INSTAGRAM =============
app.post('/webhook/instagram', async (req, res) => {
    const body = req.body;
    
    console.log('📨 EVENTO RECEBIDO DO INSTAGRAM:');
    console.log('='.repeat(50));
    console.log(JSON.stringify(body, null, 2));
    console.log('='.repeat(50));
    
    try {
        if (body.object === 'instagram') {
            console.log('📱 Processando evento do Instagram');
            for (const entry of body.entry) {
                await processInstagramEntry(entry);
            }
        } else if (body.object === 'page') {
            console.log('📄 Processando evento da Página Facebook');
            for (const entry of body.entry) {
                await processPageEntry(entry);
            }
        } else {
            console.log('⚠️ Tipo de evento desconhecido:', body.object);
        }
        
        res.status(200).send('EVENT_RECEIVED');
    } catch (error) {
        console.error('❌ ERRO AO PROCESSAR EVENTO:', error);
        res.status(200).send('ERROR_BUT_OK');
    }
});

// ============= PROCESSAR ENTRADAS DO INSTAGRAM =============
async function processInstagramEntry(entry) {
    const instagramId = entry.id;
    const time = entry.time;
    
    console.log(`🔄 Processando entrada Instagram ID: ${instagramId}`);
    
    // Mensagens diretas
    if (entry.messaging && entry.messaging.length > 0) {
        console.log(`💬 ${entry.messaging.length} mensagem(ns) recebida(s)`);
        for (const messagingEvent of entry.messaging) {
            await processInstagramMessage(messagingEvent, instagramId);
        }
    }
    
    // Comentários e mudanças
    if (entry.changes && entry.changes.length > 0) {
        console.log(`📝 ${entry.changes.length} mudança(s) detectada(s)`);
        for (const change of entry.changes) {
            if (change.field === 'comments') {
                await processInstagramComment(change.value, instagramId);
            } else if (change.field === 'live_comments') {
                await processInstagramLiveComment(change.value, instagramId);
            } else {
                console.log(`🔍 Campo detectado: ${change.field}`);
            }
        }
    }
}

async function processPageEntry(entry) {
    console.log('📄 Processando entrada da página Facebook');
    
    if (entry.messaging) {
        for (const messagingEvent of entry.messaging) {
            if (messagingEvent.message && messagingEvent.message.is_echo !== true) {
                await processInstagramMessage(messagingEvent, entry.id);
            }
        }
    }
}

// ============= PROCESSAR MENSAGENS DIRETAS =============
async function processInstagramMessage(messagingEvent, instagramId) {
    try {
        const senderId = messagingEvent.sender?.id;
        const recipientId = messagingEvent.recipient?.id;
        const timestamp = messagingEvent.timestamp;
        const message = messagingEvent.message;
        
        if (!senderId || !message) {
            console.log('⚠️ Mensagem incompleta, ignorando');
            return;
        }
        
        if (message.is_echo) {
            console.log('🔁 Mensagem echo ignorada');
            return;
        }
        
        console.log('💬 NOVA MENSAGEM INSTAGRAM:');
        console.log(`👤 Remetente: ${senderId}`);
        console.log(`📱 Destinatário: ${recipientId}`);
        console.log(`📝 Texto: ${message.text || 'Sem texto'}`);
        console.log(`🕐 Timestamp: ${timestamp}`);
        
        // Obter informações do usuário
        const userInfo = await getInstagramUserInfo(senderId);
        
        // Preparar dados para sua plataforma
        const messageData = {
            type: 'instagram_message',
            platform: 'instagram',
            source_id: senderId,
            recipient_id: recipientId,
            instagram_id: instagramId,
            message: {
                id: message.mid,
                text: message.text,
                timestamp: timestamp,
                attachments: message.attachments || []
            },
            user: userInfo,
            raw_data: messagingEvent
        };
        
        // Enviar para sua plataforma
        await sendToYourPlatform(messageData);
        
        // Opcional: Resposta automática
        // await sendInstagramMessage(senderId, 'Olá! Recebemos sua mensagem. Em breve um atendente responderá! 😊');
        
    } catch (error) {
        console.error('❌ Erro ao processar mensagem:', error);
    }
}

// ============= PROCESSAR COMENTÁRIOS =============
async function processInstagramComment(commentData, instagramId) {
    try {
        console.log('💭 NOVO COMENTÁRIO INSTAGRAM:');
        console.log(`📝 Texto: ${commentData.text}`);
        console.log(`👤 De: ${commentData.from?.username} (ID: ${commentData.from?.id})`);
        console.log(`📱 Post: ${commentData.media?.id}`);
        
        const commentInfo = {
            type: 'instagram_comment',
            platform: 'instagram',
            comment_id: commentData.id,
            post_id: commentData.media?.id,
            instagram_id: instagramId,
            user: {
                id: commentData.from?.id,
                username: commentData.from?.username
            },
            comment: {
                text: commentData.text,
                created_time: commentData.created_time,
                parent_id: commentData.parent_id
            },
            raw_data: commentData
        };
        
        await sendToYourPlatform(commentInfo);
        
    } catch (error) {
        console.error('❌ Erro ao processar comentário:', error);
    }
}

// ============= PROCESSAR COMENTÁRIOS AO VIVO =============
async function processInstagramLiveComment(liveCommentData, instagramId) {
    try {
        console.log('📺 COMENTÁRIO EM LIVE:');
        console.log(`📝 Texto: ${liveCommentData.text}`);
        console.log(`👤 De: ${liveCommentData.from?.username}`);
        
        const liveCommentInfo = {
            type: 'instagram_live_comment',
            platform: 'instagram',
            comment_id: liveCommentData.id,
            live_video_id: liveCommentData.media?.id,
            instagram_id: instagramId,
            user: {
                id: liveCommentData.from?.id,
                username: liveCommentData.from?.username
            },
            comment: {
                text: liveCommentData.text,
                created_time: liveCommentData.created_time
            },
            raw_data: liveCommentData
        };
        
        await sendToYourPlatform(liveCommentInfo);
        
    } catch (error) {
        console.error('❌ Erro ao processar comentário ao vivo:', error);
    }
}

// ============= OBTER INFORMAÇÕES DO USUÁRIO =============
async function getInstagramUserInfo(userId) {
    try {
        const response = await axios.get(`https://graph.facebook.com/v18.0/${userId}`, {
            params: {
                fields: 'id,username,name,profile_pic',
                access_token: FACEBOOK_PAGE_ACCESS_TOKEN
            },
            timeout: 5000
        });
        
        console.log('✅ Info do usuário obtida:', response.data);
        return response.data;
        
    } catch (error) {
        console.error('❌ Erro ao obter info do usuário:', error.response?.data || error.message);
        return {
            id: userId,
            username: 'desconhecido',
            name: 'Usuário Desconhecido',
            profile_pic: null
        };
    }
}

// ============= ENVIAR PARA SUA PLATAFORMA =============
async function sendToYourPlatform(data) {
    try {
        console.log('📤 ENVIANDO PARA PLATAFORMA DE ATENDIMENTO...');
        console.log('Dados a enviar:', JSON.stringify(data, null, 2));
        
        if (!PLATFORM_API_URL) {
            console.log('⚠️ URL da plataforma não configurada - dados não enviados');
            console.log('Configure PLATFORM_API_URL no .env');
            return;
        }
        
        if (!PLATFORM_API_TOKEN) {
            console.log('⚠️ Token da plataforma não configurado - enviando sem autenticação');
        }
        
        const headers = {
            'Content-Type': 'application/json',
            'User-Agent': 'Instagram-Webhook/1.0'
        };
        
        if (PLATFORM_API_TOKEN) {
            headers['Authorization'] = `Bearer ${PLATFORM_API_TOKEN}`;
        }
        
        const response = await axios.post(PLATFORM_API_URL, data, {
            headers,
            timeout: 10000
        });
        
        console.log('✅ ENVIADO PARA PLATAFORMA COM SUCESSO!');
        console.log(`Status: ${response.status}`);
        console.log('Response:', response.data);
        
    } catch (error) {
        console.error('❌ ERRO AO ENVIAR PARA PLATAFORMA:', {
            status: error.response?.status,
            statusText: error.response?.statusText,
            data: error.response?.data,
            message: error.message
        });
    }
}

// ============= ENVIAR MENSAGEM PELO INSTAGRAM =============
async function sendInstagramMessage(recipientId, messageText) {
    try {
        console.log(`📱 Enviando mensagem Instagram para: ${recipientId}`);
        console.log(`📝 Mensagem: ${messageText}`);
        
        const response = await axios.post(
            `https://graph.facebook.com/v18.0/me/messages`,
            {
                recipient: { id: recipientId },
                message: { text: messageText }
            },
            {
                params: { access_token: FACEBOOK_PAGE_ACCESS_TOKEN },
                headers: { 'Content-Type': 'application/json' },
                timeout: 10000
            }
        );
        
        console.log('✅ Mensagem enviada com sucesso!');
        return response.data;
        
    } catch (error) {
        console.error('❌ Erro ao enviar mensagem Instagram:', error.response?.data || error.message);
        throw error;
    }
}

// ============= ENDPOINT PARA SUA PLATAFORMA ENVIAR MENSAGENS =============
app.post('/send-instagram-message', async (req, res) => {
    try {
        const { recipient_id, message } = req.body;
        
        if (!recipient_id || !message) {
            return res.status(400).json({ 
                success: false, 
                error: 'recipient_id e message são obrigatórios' 
            });
        }
        
        // Verificar autenticação se token estiver configurado
        if (PLATFORM_API_TOKEN) {
            const authHeader = req.headers.authorization;
            if (authHeader !== `Bearer ${PLATFORM_API_TOKEN}`) {
                return res.status(401).json({ 
                    success: false, 
                    error: 'Token de autorização inválido' 
                });
            }
        }
        
        const result = await sendInstagramMessage(recipient_id, message);
        res.json({ success: true, data: result });
        
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// ============= ENDPOINTS DE TESTE =============
app.get('/test', (req, res) => {
    const config = {
        platform_configured: !!(PLATFORM_API_URL && PLATFORM_API_TOKEN),
        platform_url: PLATFORM_API_URL ? 'Configurado' : 'Não configurado',
        platform_token: PLATFORM_API_TOKEN ? 'Configurado' : 'Não configurado',
        facebook_token_configured: !!FACEBOOK_PAGE_ACCESS_TOKEN,
        webhook_token: WEBHOOK_VERIFY_TOKEN
    };
    
    res.json({
        status: '✅ Webhook Instagram funcionando!',
        timestamp: new Date().toISOString(),
        config
    });
});

app.post('/test-platform', async (req, res) => {
    try {
        const testData = {
            type: 'test',
            platform: 'instagram',
            message: 'Teste de conexão da webhook Instagram',
            timestamp: new Date().toISOString(),
            test: true
        };
        
        await sendToYourPlatform(testData);
        res.json({ 
            success: true, 
            message: 'Teste enviado com sucesso para sua plataforma!' 
        });
        
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// ============= INICIALIZAÇÃO DO SERVIDOR =============
app.listen(PORT, () => {
    console.log('\n' + '='.repeat(60));
    console.log('🚀 WEBHOOK INSTAGRAM INICIADA!');
    console.log('='.repeat(60));
    console.log(`📱 Servidor rodando na porta: ${PORT}`);
    console.log(`🌐 Webhook URL: http://localhost:${PORT}/webhook/instagram`);
    console.log(`🔧 Test URL: http://localhost:${PORT}/test`);
    console.log(`📤 Send Message URL: http://localhost:${PORT}/send-instagram-message`);
    console.log('='.repeat(60));
    
    console.log('📋 STATUS DAS CONFIGURAÇÕES:');
    console.log(`✅ Facebook Token: ${FACEBOOK_PAGE_ACCESS_TOKEN ? 'Configurado ✓' : '❌ Não configurado'}`);
    console.log(`✅ Platform URL: ${PLATFORM_API_URL ? 'Configurado ✓' : '❌ Não configurado'}`);
    console.log(`✅ Platform Token: ${PLATFORM_API_TOKEN ? 'Configurado ✓' : '❌ Não configurado'}`);
    console.log(`✅ Webhook Token: ${WEBHOOK_VERIFY_TOKEN}`);
    console.log('='.repeat(60));
    
    if (!FACEBOOK_PAGE_ACCESS_TOKEN) {
        console.log('⚠️  CONFIGURE O FACEBOOK_PAGE_ACCESS_TOKEN NO .ENV');
    }
    
    if (!PLATFORM_API_URL) {
        console.log('⚠️  CONFIGURE O PLATFORM_API_URL NO .ENV');
    }
    
    console.log('\n✅ Webhook pronta para receber eventos do Instagram!');
});

// Tratamento de erros não capturados
process.on('uncaughtException', (error) => {
    console.error('❌ Erro não capturado:', error);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ Promise rejeitada não tratada:', reason);
});

module.exports = app;