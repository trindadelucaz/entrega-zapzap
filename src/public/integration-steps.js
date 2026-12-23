// Etapas do cadastro de integração.
const integrationSteps=createSteps($('#integration-form'),{nav:$('#integration-steps'),back:$('#integration-back'),next:$('#integration-next'),save:$('#integration-save'),
 steps:[{title:'Plataforma',elements:[$('#integration-step-platform')]},{title:'Token',elements:[$('#integration-step-token')]},{title:'Produtos e códigos',elements:[$('#integration-step-products')]}]});
