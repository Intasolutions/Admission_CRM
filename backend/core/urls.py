"""URL configuration for the Admission CRM."""
from django.contrib import admin
from django.urls import path, include
from rest_framework_simplejwt.views import TokenBlacklistView, TokenRefreshView

from leads.views import ThrottledTokenObtainPairView

# Admin Site Customization
admin.site.site_header = "INTA CRM Administration"
admin.site.site_title = "INTA CRM Admin Portal"
admin.site.index_title = "Welcome to INTA CRM Management"

# Uploaded lead documents are NOT served from /media/: the API hands out short-lived signed
# links to /api/documents/<id>/download/ instead (see leads/utils_documents.py).
urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/token/', ThrottledTokenObtainPairView.as_view(), name='token_obtain_pair'),
    path('api/token/refresh/', TokenRefreshView.as_view(), name='token_refresh'),
    path('api/token/blacklist/', TokenBlacklistView.as_view(), name='token_blacklist'),
    path('api/', include('leads.urls')),
]
