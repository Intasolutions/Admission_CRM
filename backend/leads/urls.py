from django.urls import path
from .views import (
    LeadViewSet, LeadStageViewSet, ActivityViewSet, 
    ReminderViewSet, UserViewSet, CustomFieldViewSet, CampaignViewSet,
    LeadDocumentViewSet, IntegrationViewSet, WorkflowViewSet, WorkflowLogViewSet,
    CallRecordViewSet, InternalTaskViewSet,
    LeadAuditLogViewSet, SheetImportView
)
from rest_framework.routers import DefaultRouter
from .views_rbac import CatalogView, MatrixView, RoleAuditLogViewSet, RoleViewSet
from .views_vault import LostReasonViewSet, LostVaultViewSet
from .views_incentives import CourseViewSet, IncentiveViewSet, SplitRuleViewSet

router = DefaultRouter()
router.register(r'leads', LeadViewSet, basename='lead')
router.register(r'stages', LeadStageViewSet)
router.register(r'activities', ActivityViewSet, basename='activity')
router.register(r'reminders', ReminderViewSet, basename='reminder')
router.register(r'users', UserViewSet)
router.register(r'custom-fields', CustomFieldViewSet)
router.register(r'campaigns', CampaignViewSet, basename='campaign')
router.register(r'documents', LeadDocumentViewSet, basename='document')
router.register(r'integrations', IntegrationViewSet, basename='integration')
router.register(r'workflows', WorkflowViewSet, basename='workflow')
router.register(r'workflow-logs', WorkflowLogViewSet, basename='workflow-log')
router.register(r'call-records', CallRecordViewSet, basename='call-record')
router.register(r'internal-tasks', InternalTaskViewSet, basename='internal-task')
router.register(r'audit-logs', LeadAuditLogViewSet, basename='audit-log')
router.register(r'roles', RoleViewSet, basename='role')
router.register(r'lost-reasons', LostReasonViewSet, basename='lost-reason')
router.register(r'lost-vault', LostVaultViewSet, basename='lost-vault')
router.register(r'courses', CourseViewSet, basename='course')
router.register(r'split-rules', SplitRuleViewSet, basename='split-rule')
router.register(r'incentives', IncentiveViewSet, basename='incentive')
router.register(r'rbac/audit', RoleAuditLogViewSet, basename='rbac-audit')

# Explicit paths must come BEFORE the router: otherwise `leads/<pk>/` swallows
# `leads/sheet_import/` (pk='sheet_import') and the webhook is unreachable.
urlpatterns = [
    path('leads/sheet_import/', SheetImportView.as_view(), name='sheet-import'),
    path('rbac/catalog/', CatalogView.as_view(), name='rbac-catalog'),
    path('rbac/matrix/', MatrixView.as_view(), name='rbac-matrix'),
] + router.urls

