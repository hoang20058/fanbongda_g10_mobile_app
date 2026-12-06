@file:OptIn(ExperimentalMaterial3Api::class)

package vn.btl.fanbongda.ui.profile

import android.util.Patterns
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import vn.btl.fanbongda.AppContainer
import vn.btl.fanbongda.data.ApiResult
import vn.btl.fanbongda.ui.Nav
import vn.btl.fanbongda.ui.appViewModel

/** FR01 — đăng ký, đăng nhập. Kiểm tra dữ liệu ở cả ứng dụng và backend. */
class AuthViewModel(private val c: AppContainer) : ViewModel() {
    data class Form(val loading: Boolean = false, val error: String? = null, val done: Boolean = false)

    private val _form = MutableStateFlow(Form())
    val form: StateFlow<Form> = _form.asStateFlow()

    fun login(email: String, password: String) {
        val err = when {
            !Patterns.EMAIL_ADDRESS.matcher(email.trim()).matches() -> "Email không hợp lệ"
            password.isEmpty() -> "Vui lòng nhập mật khẩu"
            else -> null
        }
        if (err != null) {
            _form.value = Form(error = err)
            return
        }
        _form.value = Form(loading = true)
        viewModelScope.launch {
            _form.value = when (val r = c.account.login(email, password)) {
                is ApiResult.Ok -> Form(done = true)
                is ApiResult.Err -> Form(error = r.message)
            }
        }
    }

    fun register(name: String, email: String, password: String, confirm: String) {
        val err = when {
            name.trim().length < 2 -> "Tên hiển thị cần ít nhất 2 ký tự"
            !Patterns.EMAIL_ADDRESS.matcher(email.trim()).matches() -> "Email không hợp lệ"
            password.length < 6 -> "Mật khẩu cần ít nhất 6 ký tự"
            password != confirm -> "Mật khẩu nhập lại không khớp"
            else -> null
        }
        if (err != null) {
            _form.value = Form(error = err)
            return
        }
        _form.value = Form(loading = true)
        viewModelScope.launch {
            _form.value = when (val r = c.account.register(email, password, name)) {
                is ApiResult.Ok -> Form(done = true)
                is ApiResult.Err -> Form(error = r.message)
            }
        }
    }
}

@Composable
fun LoginScreen(nav: Nav) {
    val vm = appViewModel { AuthViewModel(it) }
    val form by vm.form.collectAsStateWithLifecycle()
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    if (form.done) {
        androidx.compose.runtime.LaunchedEffect(Unit) { nav.afterLogin() }
    }
    AuthScaffold("Đăng nhập", nav) {
        EmailField(email) { email = it }
        PasswordField("Mật khẩu", password, ImeAction.Done) { password = it }
        form.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
        Button(onClick = { vm.login(email, password) }, enabled = !form.loading, modifier = Modifier.fillMaxWidth()) {
            if (form.loading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("Đăng nhập")
        }
        TextButton(onClick = { nav.register() }, modifier = Modifier.fillMaxWidth()) { Text("Chưa có tài khoản? Đăng ký") }
    }
}

@Composable
fun RegisterScreen(nav: Nav) {
    val vm = appViewModel { AuthViewModel(it) }
    val form by vm.form.collectAsStateWithLifecycle()
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var confirm by rememberSaveable { mutableStateOf("") }
    if (form.done) {
        androidx.compose.runtime.LaunchedEffect(Unit) { nav.afterRegister() }
    }
    AuthScaffold("Tạo tài khoản", nav) {
        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            label = { Text("Tên hiển thị") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
        )
        EmailField(email) { email = it }
        PasswordField("Mật khẩu (ít nhất 6 ký tự)", password, ImeAction.Next) { password = it }
        PasswordField("Nhập lại mật khẩu", confirm, ImeAction.Done) { confirm = it }
        form.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
        Button(onClick = { vm.register(name, email, password, confirm) }, enabled = !form.loading, modifier = Modifier.fillMaxWidth()) {
            if (form.loading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("Đăng ký")
        }
        Text(
            "Mật khẩu được mã hóa một chiều trên máy chủ, không lưu dạng văn bản thuần.",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun AuthScaffold(title: String, nav: Nav, content: @Composable () -> Unit) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title) },
                navigationIcon = { IconButton(onClick = { nav.back() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Quay lại") } },
            )
        },
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) { content() }
    }
}

@Composable
private fun EmailField(value: String, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text("Email") },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
    )
}

@Composable
private fun PasswordField(label: String, value: String, ime: ImeAction, onChange: (String) -> Unit) {
    var visible by rememberSaveable { mutableStateOf(false) }
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
        visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ime),
        trailingIcon = {
            IconButton(onClick = { visible = !visible }) {
                Icon(if (visible) Icons.Filled.VisibilityOff else Icons.Filled.Visibility, contentDescription = if (visible) "Ẩn mật khẩu" else "Hiện mật khẩu")
            }
        },
    )
}
