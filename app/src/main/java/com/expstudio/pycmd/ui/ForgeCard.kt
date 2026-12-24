package com.expstudio.pycmd.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.expstudio.pycmd.engine.Engines
import com.expstudio.pycmd.engine.ForgeSync

/** The setting "Run code with", and Forge's languages. Only on Atlarilic OS. */
@Composable
fun ForgeCard(viewModel: MainViewModel) {
    val on by Engines.forgeOn.collectAsState()
    val languages by viewModel.forgeLanguages.collectAsState()
    var choosing by remember { mutableStateOf(false) }
    LaunchedEffect(on) { viewModel.refreshForge() }

    PyCard {
        Column(Modifier.fillMaxWidth()) {
            Text("Run code with", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(selected = on, onClick = { viewModel.useForge(true) }, label = { Text("Forge") })
                FilterChip(selected = !on, onClick = { viewModel.useForge(false) }, label = { Text("PyCmd") })
            }
            Text(
                if (on) {
                    "Files you run and new terminals use this phone's own compilers. The Python console, Servers and lessons stay in PyCmd."
                } else {
                    "Everything runs inside PyCmd, as on other phones."
                },
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (on && languages.isNotEmpty()) {
                TextButton(onClick = { choosing = true }) {
                    Text("Languages: ${languages.count { it.installed }} of ${languages.size} installed")
                }
            }
        }
    }

    if (choosing) {
        ListDialog("Languages in Forge", onDismiss = { choosing = false }) {
            languages.sortedBy { !it.installed }.forEach { language ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(language.name, style = MaterialTheme.typography.bodyMedium)
                        Text(
                            if (language.installed) "Installed" else "About ${language.downloadMb} MB to download",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (!language.installed) {
                        TextButton(onClick = { viewModel.installForgeLanguage(language.id) }) { Text("Install") }
                    }
                }
                Spacer(Modifier.height(8.dp))
            }
        }
    }
}

/** A file changed in Forge and in PyCmd. Closing the question keeps PyCmd's file: that never loses the user's work. */
@Composable
fun ForgeConflictDialog(question: Engines.Question) {
    AlertDialog(
        onDismissRequest = { question.answer(ForgeSync.Choice.KEEP) },
        title = { Text("This file changed in both places", style = MaterialTheme.typography.titleMedium) },
        text = { Text("The program made or changed ${question.path}, and PyCmd has a different version of it. Which one do you want?") },
        confirmButton = {
            Column(horizontalAlignment = Alignment.End) {
                TextButton(onClick = { question.answer(ForgeSync.Choice.BOTH) }) { Text("Keep both") }
                TextButton(onClick = { question.answer(ForgeSync.Choice.KEEP) }) { Text("Keep PyCmd's") }
                TextButton(onClick = { question.answer(ForgeSync.Choice.TAKE) }) {
                    Text("Use the program's", color = MaterialTheme.colorScheme.error)
                }
            }
        },
    )
}
